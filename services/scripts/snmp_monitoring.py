from __future__ import annotations

import time

from services.data_plane import DataPlane, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.snmp_client import SnmpSession, map_concurrently, rendered_value, wire_varbind


async def collect(context):
    return await context.run_python_module("services.scripts.snmp_monitoring")


SERVICE = ServiceSpec(
    id="snmp-monitoring",
    name="SNMP Monitoring",
    description="Polls enabled SNMP devices and stores their latest readings and history.",
    script="services/scripts/snmp_monitoring.py",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)


SYSTEM_OIDS = [
    "1.3.6.1.2.1.1.1.0",
    "1.3.6.1.2.1.1.3.0",
    "1.3.6.1.2.1.1.4.0",
    "1.3.6.1.2.1.1.5.0",
    "1.3.6.1.2.1.1.6.0",
]
EMPTY_SYSTEM = {"descr": None, "name": None, "location": None, "contact": None, "uptimeSeconds": None}


def number(config: dict[str, object], key: str, fallback: int) -> int:
    value = config.get(key)
    return int(value) if isinstance(value, (int, float)) else fallback


async def poll_device(record: dict[str, object], config: dict[str, object]) -> dict[str, object]:
    session = await SnmpSession.open(record, config)

    async def read_object(item: dict[str, object]) -> dict[str, object]:
        base = {
            "objectId": item["id"],
            "label": item["label"],
            "oid": item["oid"],
            "mode": item.get("mode", "scalar"),
            "unit": item.get("unit"),
        }
        try:
            if item.get("mode") == "walk":
                varbinds = await session.walk(str(item["oid"]), number(config, "walkMaxRows", 50))
            else:
                varbinds = await session.get([str(item["oid"])])
                if varbinds and varbinds[0][1].__class__.__name__ in {"NoSuchInstance", "NoSuchObject"} and not str(item["oid"]).endswith(".0"):
                    varbinds = await session.get([f"{item['oid']}.0"])
            failed = next(
                (value for value in varbinds if value[1].__class__.__name__ in {"NoSuchInstance", "NoSuchObject", "EndOfMibView"}),
                None,
            )
            if failed:
                return {**base, "ok": False, "error": failed[1].prettyPrint(), "varbinds": []}
            if not varbinds:
                return {**base, "ok": False, "error": "The agent returned no value for this OID", "varbinds": []}
            return {**base, "ok": True, "error": None, "varbinds": [wire_varbind(value) for value in varbinds]}
        except Exception as error:
            return {**base, "ok": False, "error": str(error) or error.__class__.__name__, "varbinds": []}

    started = time.monotonic()
    try:
        system_values = await session.get(SYSTEM_OIDS)
        latency_ms = round((time.monotonic() - started) * 1000)
        values = [rendered_value(value[1]) for value in system_values]
        readings = [await read_object(item) for item in record.get("objects", [])]
        uptime = values[1] if len(values) > 1 else None
        return {
            "reachable": True,
            "latencyMs": latency_ms,
            "error": None,
            "system": {
                "descr": str(values[0]) if len(values) > 0 and values[0] is not None else None,
                "uptimeSeconds": int(uptime) // 100 if isinstance(uptime, int) else None,
                "contact": str(values[2]) if len(values) > 2 and values[2] is not None else None,
                "name": str(values[3]) if len(values) > 3 and values[3] is not None else None,
                "location": str(values[4]) if len(values) > 4 and values[4] is not None else None,
            },
            "readings": readings,
        }
    finally:
        session.close()


async def collect_snmp(data: DataPlane) -> dict[str, object]:
    if not data.feature_enabled("snmp-monitoring"):
        return {"skipped": "feature disabled", "devices": 0}
    config = data.config("snmp-monitoring")
    records = [record for record in data.records("snmp") if record.get("enabled")]
    previous = data.snapshots("snmp-monitoring")
    started = time.monotonic()
    healthy = 0

    async def poll(record: dict[str, object]) -> None:
        nonlocal healthy
        device_id = str(record["id"])
        prior = previous.get(device_id, {}).get("snapshot", {})
        checked_at = iso_now()
        try:
            outcome = await poll_device(record, config)
        except Exception as error:
            outcome = {"reachable": False, "latencyMs": None, "error": str(error), "system": EMPTY_SYSTEM, "readings": []}
        failures = 0 if outcome["reachable"] else int(prior.get("consecutiveFailures") or 0) + 1
        if outcome["reachable"]:
            state = "ok"
            healthy += 1
        elif failures >= number(config, "failuresBeforeDown", 2):
            state = "down"
        else:
            state = prior.get("state", "unknown")
        status = {
            "deviceId": device_id,
            "state": state,
            "lastPolledAt": checked_at,
            "lastOkAt": checked_at if outcome["reachable"] else prior.get("lastOkAt"),
            "latencyMs": outcome["latencyMs"],
            "consecutiveFailures": failures,
            "error": outcome["error"],
            "system": outcome["system"] if outcome["reachable"] else prior.get("system", outcome["system"]),
            "readings": outcome["readings"] if outcome["reachable"] else prior.get("readings", []),
        }
        metrics: dict[str, float] = {}
        for reading in status["readings"]:
            if not reading.get("ok") or reading.get("mode") != "scalar" or not reading.get("varbinds"):
                continue
            value = reading["varbinds"][0].get("value")
            try:
                metrics[str(reading["objectId"])] = float(value)
            except (TypeError, ValueError):
                pass
        data.record(
            "snmp-monitoring",
            device_id,
            checked_at,
            status,
            {"at": checked_at, "state": state, "latencyMs": status["latencyMs"], "metrics": metrics},
            number(config, "retentionSeconds", 3600),
        )

    await map_concurrently(records, number(config, "maxConcurrentPolls", 10), poll)
    return {
        "devices": len(records),
        "healthy": healthy,
        "durationMs": round((time.monotonic() - started) * 1000),
    }


if __name__ == "__main__":
    main(collect_snmp)

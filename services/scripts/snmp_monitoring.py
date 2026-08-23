from __future__ import annotations

import time

from services.data_plane import DataPlane, decrypt_secret, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.ucm_client import map_concurrently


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


def rendered_value(value) -> str | int | None:
    type_name = value.__class__.__name__
    if type_name in {
        "Integer", "Integer32", "Counter32", "Counter64", "Gauge32", "Unsigned32", "TimeTicks",
    }:
        return int(value)
    if type_name == "OctetString":
        raw = bytes(value.asOctets())
        try:
            text = raw.decode("utf-8")
            if all(character in "\t\r\n" or 32 <= ord(character) <= 126 for character in text):
                return text
        except UnicodeDecodeError:
            pass
        return ":".join(f"{byte:02x}" for byte in raw)
    text = value.prettyPrint()
    return text if text else None


def wire_varbind(varbind) -> dict[str, object]:
    return {
        "oid": varbind[0].prettyPrint(),
        "value": rendered_value(varbind[1]),
        "type": varbind[1].__class__.__name__,
    }


async def poll_device(record: dict[str, object], config: dict[str, object]) -> dict[str, object]:
    try:
        from pysnmp.hlapi.v3arch import asyncio as snmp
    except ImportError as error:
        raise RuntimeError("SNMP collection needs pysnmp. Run: pip install -r services/requirements.txt") from error

    version = str(record.get("version") or config.get("defaultVersion") or "2c")
    if version == "3":
        security_name = str(record.get("securityName") or "")
        security_level = str(record.get("securityLevel") or "authNoPriv")
        auth_key = decrypt_secret(record.get("authKey"))
        priv_key = decrypt_secret(record.get("privKey"))
        if not security_name:
            raise RuntimeError("SNMPv3 needs a security (user) name — add one to the device")
        if security_level != "noAuthNoPriv" and not auth_key:
            raise RuntimeError("SNMPv3 authentication is selected but no authentication key is stored")
        if security_level == "authPriv" and not priv_key:
            raise RuntimeError("SNMPv3 privacy is selected but no privacy key is stored")
        auth_protocols = {
            "md5": snmp.usmHMACMD5AuthProtocol,
            "sha": snmp.usmHMACSHAAuthProtocol,
            "sha224": snmp.usmHMAC128SHA224AuthProtocol,
            "sha256": snmp.usmHMAC192SHA256AuthProtocol,
            "sha384": snmp.usmHMAC256SHA384AuthProtocol,
            "sha512": snmp.usmHMAC384SHA512AuthProtocol,
        }
        priv_protocols = {
            "des": snmp.usmDESPrivProtocol,
            "aes": snmp.usmAesCfb128Protocol,
            "aes256b": snmp.usmAesBlumenthalCfb256Protocol,
            "aes256r": snmp.usmAesCfb256Protocol,
        }
        auth = snmp.UsmUserData(
            security_name,
            authKey=auth_key if security_level != "noAuthNoPriv" else None,
            privKey=priv_key if security_level == "authPriv" else None,
            authProtocol=(
                auth_protocols.get(str(record.get("authProtocol")))
                if security_level != "noAuthNoPriv"
                else None
            ),
            privProtocol=(
                priv_protocols.get(str(record.get("privProtocol")))
                if security_level == "authPriv"
                else None
            ),
        )
    else:
        community = decrypt_secret(record.get("community")) or config.get("defaultCommunity")
        if not community:
            raise RuntimeError("No community string for this device, and no default community is set in Settings")
        auth = snmp.CommunityData("noc-portal", str(community), mpModel=0 if version == "1" else 1)

    engine = snmp.SnmpEngine()
    transport = await snmp.UdpTransportTarget.create(
        (str(record["host"]), int(record.get("port") or 161)),
        timeout=number(config, "timeoutSeconds", 5),
        retries=number(config, "retries", 1),
    )
    context = snmp.ContextData()

    async def get(oids: list[str]):
        indication, status, index, varbinds = await snmp.get_cmd(
            engine,
            auth,
            transport,
            context,
            *(snmp.ObjectType(snmp.ObjectIdentity(oid)) for oid in oids),
            lookupMib=False,
        )
        if indication:
            raise RuntimeError(str(indication))
        if status:
            position = int(index) - 1 if index else 0
            oid = varbinds[position][0].prettyPrint() if varbinds else "request"
            raise RuntimeError(f"{status.prettyPrint()} at {oid}")
        return list(varbinds)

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
                varbinds = []
                async for indication, status, index, batch in snmp.walk_cmd(
                    engine,
                    auth,
                    transport,
                    context,
                    snmp.ObjectType(snmp.ObjectIdentity(str(item["oid"]))),
                    lookupMib=False,
                    lexicographicMode=False,
                    maxRows=number(config, "walkMaxRows", 50),
                ):
                    if indication:
                        raise RuntimeError(str(indication))
                    if status:
                        raise RuntimeError(status.prettyPrint())
                    varbinds.extend(batch)
            else:
                varbinds = await get([str(item["oid"])])
                if varbinds and varbinds[0][1].__class__.__name__ in {"NoSuchInstance", "NoSuchObject"} and not str(item["oid"]).endswith(".0"):
                    varbinds = await get([f"{item['oid']}.0"])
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
        system_values = await get(SYSTEM_OIDS)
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
        engine.close_dispatcher()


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

from __future__ import annotations

import time

from services.data_plane import DataPlane, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.snmp_client import map_concurrently
from services.scripts.ucm_snmp import UcmSnmpClient


EMPTY_CALLS = {
    "total": None,
    "internal": None,
    "outbound": None,
    "inbound": None,
    "answered": None,
    "failed": None,
    "busy": None,
    "unanswered": None,
    "concurrent": None,
}
EMPTY_NETWORK = {
    "status": None,
    "name": None,
    "mac": None,
    "ipAddress": None,
    "subnetMask": None,
    "gateway": None,
    "connectionType": None,
    "primaryDns": None,
    "secondaryDns": None,
}


async def collect(context):
    return await context.run_python_module("services.scripts.ucm")


SERVICE = ServiceSpec(
    id="ucm",
    name="UCM Fleet",
    description="Collects UCM calls, system health, network state, trunks, and attacks over SNMP.",
    script="services/scripts/ucm.py",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)


async def collect_ucm(data: DataPlane) -> dict[str, object]:
    if not data.feature_enabled("ucm"):
        return {"skipped": "feature disabled", "appliances": 0}
    config = data.config("ucm")
    records = [record for record in data.records("ucm") if record.get("enabled")]
    previous = data.snapshots("ucm")
    started = time.monotonic()
    online = 0

    async def poll(record: dict[str, object]) -> None:
        nonlocal online
        ucm_id = str(record["id"])
        checked_at = iso_now()
        prior = previous.get(ucm_id, {}).get("snapshot", {})
        request_started = time.monotonic()
        try:
            client = UcmSnmpClient(record, config, int(config.get("timeoutSeconds") or 8))
            result = await client.system()
            status = {
                "ucmId": ucm_id,
                "state": "online",
                "lastCheckedAt": checked_at,
                "lastOnlineAt": checked_at,
                "latencyMs": round((time.monotonic() - request_started) * 1000),
                **result,
                "error": None,
            }
            online += 1
        except Exception as error:
            status = {
                "ucmId": ucm_id,
                "state": "offline",
                "lastCheckedAt": checked_at,
                "lastOnlineAt": prior.get("lastOnlineAt"),
                "latencyMs": None,
                "hostName": prior.get("hostName"),
                "model": prior.get("model"),
                "hardwareVersion": prior.get("hardwareVersion"),
                "firmwareVersion": prior.get("firmwareVersion"),
                "serialNumber": prior.get("serialNumber"),
                "uptime": prior.get("uptime"),
                "diskUsage": prior.get("diskUsage"),
                "memoryUsage": prior.get("memoryUsage"),
                "averageCpuLoad": prior.get("averageCpuLoad"),
                "asteriskStatus": prior.get("asteriskStatus"),
                "cpuTopProcesses": prior.get("cpuTopProcesses"),
                "memoryTopProcesses": prior.get("memoryTopProcesses"),
                "calls": prior.get("calls", EMPTY_CALLS),
                "lan": prior.get("lan", EMPTY_NETWORK),
                "wan": prior.get("wan", EMPTY_NETWORK),
                "attacks": prior.get("attacks", []),
                "trunks": prior.get("trunks", []),
                "error": str(error) or error.__class__.__name__,
            }
        metrics = {"trunksTotal": len(status["trunks"])}
        concurrent_calls = status.get("calls", {}).get("concurrent")
        if isinstance(concurrent_calls, (int, float)):
            metrics["concurrentCalls"] = concurrent_calls
        data.record(
            "ucm",
            ucm_id,
            checked_at,
            status,
            {
                "at": checked_at,
                "state": status["state"],
                "latencyMs": status["latencyMs"],
                "metrics": metrics,
            },
            int(config.get("retentionSeconds") or 3600),
        )

    await map_concurrently(records, int(config.get("maxConcurrentPolls") or 4), poll)
    return {
        "appliances": len(records),
        "online": online,
        "durationMs": round((time.monotonic() - started) * 1000),
    }


if __name__ == "__main__":
    main(collect_ucm)

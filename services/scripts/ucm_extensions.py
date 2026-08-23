from __future__ import annotations

import time

from services.data_plane import DataPlane, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.snmp_client import map_concurrently
from services.scripts.ucm_snmp import UcmSnmpClient


async def collect(context):
    return await context.run_python_module("services.scripts.ucm_extensions")


SERVICE = ServiceSpec(
    id="ucm-extensions",
    name="UCM Extension Status",
    description="Collects the live UCM extension table over SNMP.",
    script="services/scripts/ucm_extensions.py",
    interval_seconds=1,
    timeout_seconds=300,
    collect=collect,
)


async def collect_extensions(data: DataPlane) -> dict[str, object]:
    if not data.feature_enabled("ucm") or not data.feature_enabled("ucm-extensions"):
        return {"skipped": "feature disabled", "appliances": 0}
    config = data.config("ucm-extensions")
    ucm_config = data.config("ucm")
    records = [record for record in data.records("ucm") if record.get("enabled")]
    previous = data.snapshots("ucm-extensions")
    started = time.monotonic()
    online = 0
    total_extensions = 0

    async def poll(record: dict[str, object]) -> None:
        nonlocal online, total_extensions
        ucm_id = str(record["id"])
        checked_at = iso_now()
        prior = previous.get(ucm_id, {}).get("snapshot", {})
        request_started = time.monotonic()
        try:
            client = UcmSnmpClient(
                record,
                ucm_config,
                int(config.get("timeoutSeconds") or 5),
            )
            extensions = await client.extensions()
            status = {
                "ucmId": ucm_id,
                "state": "online",
                "lastCheckedAt": checked_at,
                "latencyMs": round((time.monotonic() - request_started) * 1000),
                "error": None,
                "extensions": extensions,
            }
            online += 1
            total_extensions += len(extensions)
        except Exception as error:
            extensions = prior.get("extensions", [])
            status = {
                "ucmId": ucm_id,
                "state": "offline",
                "lastCheckedAt": checked_at,
                "latencyMs": None,
                "error": str(error) or error.__class__.__name__,
                "extensions": extensions,
            }
        counts = {state: 0 for state in ("idle", "in-use", "busy", "ringing", "unavailable")}
        registered = 0
        for extension in extensions:
            if extension.get("registered") is True or (
                extension.get("registered") is None and extension.get("addresses")
            ):
                registered += 1
            state = extension.get("state")
            if state in counts:
                counts[state] += 1
        data.record(
            "ucm-extensions",
            ucm_id,
            checked_at,
            status,
            {
                "at": checked_at,
                "state": status["state"],
                "latencyMs": status["latencyMs"],
                "metrics": {
                    "total": len(extensions),
                    "registered": registered,
                    "idle": counts["idle"],
                    "inUse": counts["in-use"] + counts["busy"],
                    "ringing": counts["ringing"],
                    "unavailable": counts["unavailable"],
                },
            },
            int(config.get("retentionSeconds") or 900),
        )

    await map_concurrently(records, int(config.get("maxConcurrentPolls") or 4), poll)
    return {
        "appliances": len(records),
        "online": online,
        "extensions": total_extensions,
        "durationMs": round((time.monotonic() - started) * 1000),
    }


if __name__ == "__main__":
    main(collect_extensions)

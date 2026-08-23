from __future__ import annotations

import time

from services.data_plane import DataPlane, decrypt_secret, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.ucm_client import UcmClient, map_concurrently


async def collect(context):
    return await context.run_python_module("services.scripts.ucm")


SERVICE = ServiceSpec(
    id="ucm",
    name="UCM Fleet",
    description="Collects UCM reachability, system identity, firmware, uptime, and trunks.",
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
            password = decrypt_secret(record.get("password"))
            if not password:
                raise RuntimeError("No API password is stored for this UCM")
            client = UcmClient(record, password, float(config.get("timeoutSeconds") or 8))
            await client.login()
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
                "model": prior.get("model"),
                "firmwareVersion": prior.get("firmwareVersion"),
                "serialNumber": prior.get("serialNumber"),
                "uptime": prior.get("uptime"),
                "systemTime": prior.get("systemTime"),
                "trunks": prior.get("trunks", []),
                "error": str(error) or error.__class__.__name__,
            }
        data.record(
            "ucm",
            ucm_id,
            checked_at,
            status,
            {
                "at": checked_at,
                "state": status["state"],
                "latencyMs": status["latencyMs"],
                "metrics": {"trunksTotal": len(status["trunks"])},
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

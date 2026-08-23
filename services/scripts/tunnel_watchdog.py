from __future__ import annotations

import asyncio
import ipaddress
import re
import sys
import time

from services.data_plane import DataPlane, iso_now
from services.models import ServiceSpec
from services.scripts.runtime import main
from services.scripts.snmp_client import map_concurrently


async def collect(context):
    return await context.run_python_module("services.scripts.tunnel_watchdog")


SERVICE = ServiceSpec(
    id="tunnel-watchdog",
    name="Tunnel Watchdog",
    description="Checks enabled branch firewalls and probes, then stores availability history.",
    script="services/scripts/tunnel_watchdog.py",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)


def number(config: dict[str, object], key: str, fallback: int) -> int:
    value = config.get(key)
    return int(value) if isinstance(value, (int, float)) else fallback


async def ping(host: str, timeout_seconds: int) -> dict[str, object]:
    try:
        version = ipaddress.ip_address(host).version
    except ValueError:
        version = 4
    if sys.platform == "win32":
        command = ["ping", "-n", "1", "-w", str(timeout_seconds * 1000), host]
    elif sys.platform == "darwin" and version == 6:
        command = ["ping6", "-n", "-c", "1", host]
    elif sys.platform == "darwin":
        command = ["ping", "-n", "-c", "1", "-W", str(timeout_seconds * 1000), host]
    else:
        command = ["ping", "-n", "-c", "1", "-W", str(timeout_seconds), host]
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout_seconds + 1)
    except FileNotFoundError:
        return {"reachable": False, "latencyMs": None, "unavailable": True, "message": "Ping is not installed on the collector host"}
    except TimeoutError:
        process.kill()
        await process.wait()
        return {"reachable": False, "latencyMs": None, "unavailable": False, "message": "Ping timed out"}
    output = f"{stdout.decode(errors='replace')}\n{stderr.decode(errors='replace')}"
    match = re.search(r"time[=<]\s*([\d.]+)\s*ms", output, re.IGNORECASE) or re.search(
        r"time\s*([\d.]+)\s*ms", output, re.IGNORECASE
    )
    latency = float(match.group(1)) if match else None
    replied = latency is not None or bool(
        re.search(r"1\s+(?:packets )?received|Received = 1|Reply from ", output, re.IGNORECASE)
    )
    return {
        "reachable": replied,
        "latencyMs": latency,
        "unavailable": False,
        "message": "ICMP reply received" if replied else "No ICMP reply received",
    }


async def probe_tcp(host: str, port: int, timeout_seconds: int) -> dict[str, object]:
    started = time.monotonic()
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout=timeout_seconds)
        writer.close()
        await writer.wait_closed()
        return {
            "reachable": True,
            "latencyMs": round((time.monotonic() - started) * 1000),
            "unavailable": False,
            "message": "TCP connection established",
        }
    except TimeoutError:
        message, unavailable = "TCP connection timed out", False
    except ConnectionRefusedError:
        message, unavailable = "TCP connection refused", False
    except OSError as error:
        unavailable = error.errno in {-2, -3}
        message = "Target could not be resolved" if unavailable else "TCP connection failed"
    return {"reachable": False, "latencyMs": None, "unavailable": unavailable, "message": message}


def status_fields(
    previous: dict[str, object],
    checked_at: str,
    result: dict[str, object],
    config: dict[str, object],
) -> dict[str, object]:
    failures = (
        0
        if result["reachable"]
        else int(previous.get("consecutiveFailures") or 0)
        if result["unavailable"]
        else int(previous.get("consecutiveFailures") or 0) + 1
    )
    latency = result.get("latencyMs")
    if result["unavailable"]:
        state = "unknown"
    elif not result["reachable"]:
        state = "down" if failures >= number(config, "failuresBeforeDown", 2) else "degraded"
    elif latency is not None and float(latency) >= number(config, "degradedLatencyMs", 250):
        state = "degraded"
    else:
        state = "up"
    error = None
    if state != "up":
        error = (
            f"Latency {round(float(latency))} ms exceeds the {number(config, 'degradedLatencyMs', 250)} ms threshold"
            if result["reachable"] and latency is not None
            else result["message"]
        )
    return {
        "state": state,
        "lastCheckedAt": checked_at,
        "lastUpAt": checked_at if result["reachable"] else previous.get("lastUpAt"),
        "latencyMs": latency,
        "consecutiveFailures": failures,
        "since": previous.get("since", checked_at) if previous.get("state") == state else checked_at,
        "error": error,
    }


def aggregate(
    tunnel_id: str,
    checked_at: str,
    gateway: dict[str, object],
    probes: list[dict[str, object]],
    previous: dict[str, object],
) -> dict[str, object]:
    down = [probe for probe in probes if probe["state"] == "down"]
    impaired = [probe for probe in probes if probe["state"] == "degraded"]
    unknown = [probe for probe in probes if probe["state"] == "unknown"]
    any_known = any(probe["state"] != "unknown" for probe in probes)
    if gateway["state"] == "down":
        state = "down"
    elif gateway["state"] == "unknown":
        state = "degraded" if any_known else "unknown"
    elif gateway["state"] == "degraded" or down or impaired or unknown:
        state = "degraded"
    else:
        state = "up"
    if gateway["state"] == "down":
        error = "Firewall gateway is down"
    elif down:
        error = f"{len(down)} of {len(probes)} {'probe is' if len(down) == 1 else 'probes are'} down"
    elif impaired:
        error = f"{len(impaired)} of {len(probes)} {'probe is' if len(impaired) == 1 else 'probes are'} degraded"
    elif unknown:
        error = f"{len(unknown)} of {len(probes)} {'probe is' if len(unknown) == 1 else 'probes are'} waiting for data"
    else:
        error = gateway.get("error")
    return {
        "tunnelId": tunnel_id,
        "state": state,
        "lastCheckedAt": checked_at,
        "lastUpAt": checked_at if state == "up" else previous.get("lastUpAt"),
        "latencyMs": gateway.get("latencyMs"),
        "consecutiveFailures": gateway["consecutiveFailures"],
        "since": previous.get("since", checked_at) if previous.get("state") == state else checked_at,
        "error": None if state == "up" else error,
    }


async def collect_tunnels(data: DataPlane) -> dict[str, object]:
    if not data.feature_enabled("tunnel-watchdog"):
        return {"skipped": "feature disabled", "tunnels": 0}
    config = data.config("tunnel-watchdog")
    records = [record for record in data.records("tunnel") if record.get("enabled")]
    previous = data.snapshots("tunnel-watchdog")
    started = time.monotonic()
    up = 0

    async def poll_tunnel(tunnel: dict[str, object]) -> None:
        nonlocal up
        tunnel_id = str(tunnel["id"])
        prior_snapshot = previous.get(tunnel_id, {}).get("snapshot", {})
        prior_status = prior_snapshot.get("status", {})
        prior_gateway = prior_snapshot.get("gateway", {})
        prior_probes = {item["probeId"]: item for item in prior_snapshot.get("probes", [])}
        checked_at = iso_now()
        enabled_probes = [probe for probe in tunnel.get("probes", []) if probe.get("enabled")]
        results = await asyncio.gather(
            ping(str(tunnel["firewallIp"]), number(config, "timeoutSeconds", 3)),
            *(
                probe_tcp(str(probe["target"]), int(probe.get("port") or 0), number(config, "timeoutSeconds", 3))
                if probe.get("protocol") == "tcp"
                else ping(str(probe["target"]), number(config, "timeoutSeconds", 3))
                for probe in enabled_probes
            ),
        )
        gateway = {
            "tunnelId": tunnel_id,
            **status_fields(prior_gateway, checked_at, results[0], config),
        }
        probes = [
            {
                "tunnelId": tunnel_id,
                "probeId": str(probe["id"]),
                **status_fields(prior_probes.get(str(probe["id"]), {}), checked_at, result, config),
            }
            for probe, result in zip(enabled_probes, results[1:])
        ]
        status = aggregate(tunnel_id, checked_at, gateway, probes, prior_status)
        if status["state"] == "up":
            up += 1
        data.record(
            "tunnel-watchdog",
            tunnel_id,
            checked_at,
            {"status": status, "gateway": gateway, "probes": probes},
            {
                "at": checked_at,
                "state": status["state"],
                "latencyMs": gateway["latencyMs"],
                "metrics": {
                    str(probe["probeId"]): probe["latencyMs"]
                    for probe in probes
                    if probe["latencyMs"] is not None
                },
            },
            number(config, "retentionSeconds", 3600),
        )
        data.record_tunnel_check(
            tunnel_id,
            {"at": checked_at, "state": status["state"], "latencyMs": gateway["latencyMs"]},
        )

    await map_concurrently(records, number(config, "maxConcurrentPings", 10), poll_tunnel)
    return {
        "tunnels": len(records),
        "up": up,
        "durationMs": round((time.monotonic() - started) * 1000),
    }


if __name__ == "__main__":
    main(collect_tunnels)

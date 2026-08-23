from services.models import ServiceSpec


async def collect(context):
    return await context.run_script("services/scripts/tunnel-watchdog.ts")


SERVICE = ServiceSpec(
    id="tunnel-watchdog",
    name="Tunnel Watchdog",
    description="Checks enabled branch firewalls and probes, then stores availability history.",
    script="services/scripts/tunnel-watchdog.ts",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)

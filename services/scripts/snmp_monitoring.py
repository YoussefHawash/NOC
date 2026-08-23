from services.models import ServiceSpec


async def collect(context):
    return await context.run_script("services/scripts/snmp-monitoring.ts")


SERVICE = ServiceSpec(
    id="snmp-monitoring",
    name="SNMP Monitoring",
    description="Polls enabled SNMP devices and stores their latest readings and history.",
    script="services/scripts/snmp-monitoring.ts",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)

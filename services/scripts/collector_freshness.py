from services.models import ServiceSpec


async def collect(context):
    return await context.collector_freshness()


SERVICE = ServiceSpec(
    id="collector-freshness",
    name="Collector freshness",
    description="Records the latest durable sample time for every collector namespace.",
    script="services/scripts/collector_freshness.py",
    interval_seconds=30,
    timeout_seconds=15,
    collect=collect,
)

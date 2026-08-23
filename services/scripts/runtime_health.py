from services.models import ServiceSpec


async def collect(context):
    return await context.database_health()


SERVICE = ServiceSpec(
    id="runtime-health",
    name="Runtime health",
    description="Proves that the isolated runner can reach its durable store.",
    script="services/scripts/runtime_health.py",
    interval_seconds=30,
    timeout_seconds=10,
    collect=collect,
)

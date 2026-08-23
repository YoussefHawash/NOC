from services.models import ServiceSpec


async def collect(context):
    return await context.run_script("services/scripts/ucm.ts")


SERVICE = ServiceSpec(
    id="ucm",
    name="UCM Fleet",
    description="Fetches enabled UCM appliances and stores PBX, extension, and trunk state.",
    script="services/scripts/ucm.ts",
    interval_seconds=60,
    timeout_seconds=300,
    collect=collect,
)

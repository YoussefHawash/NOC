from services.models import ServiceSpec


async def collect(context):
    return {"counts": await context.inventory_counts()}


SERVICE = ServiceSpec(
    id="fleet-inventory",
    name="Fleet inventory",
    description="Snapshots the number of branches, tunnels, UCM appliances, and SNMP devices.",
    script="services/scripts/fleet_inventory.py",
    interval_seconds=60,
    timeout_seconds=15,
    collect=collect,
)

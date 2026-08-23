from services.models import ServiceSpec
from services.scripts import collector_freshness, fleet_inventory, runtime_health


SERVICES: tuple[ServiceSpec, ...] = (
    runtime_health.SERVICE,
    fleet_inventory.SERVICE,
    collector_freshness.SERVICE,
)

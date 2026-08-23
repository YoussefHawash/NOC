from services.models import ServiceSpec
from services.scripts import snmp_monitoring, tunnel_watchdog, ucm, ucm_extensions


SERVICES: tuple[ServiceSpec, ...] = (
    snmp_monitoring.SERVICE,
    tunnel_watchdog.SERVICE,
    ucm.SERVICE,
    ucm_extensions.SERVICE,
)

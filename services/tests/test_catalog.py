import tempfile
import unittest
from pathlib import Path

from services.catalog import SERVICES
from services.store import JsonStore


class ServiceCatalogTest(unittest.TestCase):
    def test_catalog_contains_the_three_portal_collectors(self) -> None:
        self.assertEqual(
            {service.id for service in SERVICES},
            {"snmp-monitoring", "tunnel-watchdog", "ucm"},
        )

    def test_sync_removes_retired_placeholder_services(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = JsonStore(Path(directory))
            path = Path(directory) / "services.json"
            path.write_text(
                '{"services":{"retired-service":{"id":"retired-service"}},"commands":[],"runs":[]}\n',
                encoding="utf-8",
            )

            store.sync(SERVICES)

            self.assertEqual(
                {row["id"] for row in store.services()},
                {"snmp-monitoring", "tunnel-watchdog", "ucm"},
            )


if __name__ == "__main__":
    unittest.main()

import unittest
from unittest.mock import AsyncMock, patch

from services.scripts.ucm_snmp import (
    ATTACK_TABLE,
    EXTENSION_TABLE,
    LEGACY_ENTERPRISE,
    TRUNK_TABLE,
    UcmSnmpClient,
    _PROFILE_CACHE,
    connection_record,
    extension_state,
)


class ObjectIdentifier:
    def __init__(self, value: str):
        self.value = value

    def prettyPrint(self) -> str:
        return self.value


class OctetString:
    def __init__(self, value: str):
        self.value = value

    def asOctets(self) -> bytes:
        return self.value.encode()


class Integer:
    def __init__(self, value: int):
        self.value = value

    def __int__(self) -> int:
        return self.value


class NoSuchObject:
    pass


def varbind(oid: str, value: str | int):
    rendered = Integer(value) if isinstance(value, int) else OctetString(value)
    return ObjectIdentifier(oid), rendered


class FakeSession:
    def __init__(self):
        self.closed = False

    async def get(self, oids: list[str]):
        values = {
            ".1.1.0": 120,
            ".1.6.0": 3,
            ".2.1.0": "UCM6302A",
            ".2.2.0": "V1.1A",
            ".2.3.0": "1.0.33.30",
            ".2.8.0": 2,
            ".3.1.0": "cairo-ucm",
            ".3.5.0": "10.9.8.10",
        }
        return [
            varbind(oid, next((value for suffix, value in values.items() if oid.endswith(suffix)), ""))
            for oid in oids
        ]

    async def walk(self, oid: str, _max_rows: int):
        if oid == EXTENSION_TABLE:
            return [
                varbind(f"{oid}.2.1", "5060"),
                varbind(f"{oid}.3.1", "6000"),
                varbind(f"{oid}.4.1", "In Use"),
                varbind(f"{oid}.5.1", "0/1/4"),
                varbind(f"{oid}.6.1", "SIP"),
            ]
        if oid == TRUNK_TABLE:
            return [
                varbind(f"{oid}.1.4", 4),
                varbind(f"{oid}.2.4", "JED"),
                varbind(f"{oid}.3.4", "peer"),
                varbind(f"{oid}.5.4", "Available"),
                varbind(f"{oid}.6.4", "10.1.8.10"),
            ]
        if oid == ATTACK_TABLE:
            return [
                varbind(f"{oid}.1.2", "attack-2"),
                varbind(f"{oid}.4.2", "203.0.113.5"),
                varbind(f"{oid}.5.2", "SIP"),
            ]
        return []

    def close(self) -> None:
        self.closed = True


class UcmSnmpClientTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        _PROFILE_CACHE.clear()
        self.record = {
            "id": "ucm-a",
            "host": "10.9.8.10",
            "port": 161,
            "version": "2c",
            "community": "encrypted-value",
        }
        self.config = {"retries": 1, "walkMaxRows": 100}

    async def test_system_maps_scalars_and_all_supported_tables(self) -> None:
        session = FakeSession()
        with patch("services.scripts.ucm_snmp.SnmpSession.open", AsyncMock(return_value=session)):
            result = await UcmSnmpClient(self.record, self.config, 5).system()

        self.assertEqual(result["hostName"], "cairo-ucm")
        self.assertEqual(result["model"], "UCM6302A")
        self.assertEqual(result["calls"]["total"], 120)
        self.assertEqual(result["calls"]["failed"], 3)
        self.assertEqual(result["calls"]["concurrent"], 2)
        self.assertEqual(result["lan"]["ipAddress"], "10.9.8.10")
        self.assertEqual(result["trunks"][0]["status"], "Available")
        self.assertEqual(result["attacks"][0]["ipAddress"], "203.0.113.5")
        self.assertTrue(session.closed)

    async def test_extensions_map_live_state_port_type_and_voicemail(self) -> None:
        session = FakeSession()
        with patch("services.scripts.ucm_snmp.SnmpSession.open", AsyncMock(return_value=session)):
            extensions = await UcmSnmpClient(self.record, self.config, 5).extensions()

        self.assertEqual(
            extensions,
            [{
                "ucmId": "ucm-a",
                "extension": "6000",
                "name": None,
                "accountType": "SIP",
                "state": "in-use",
                "registered": True,
                "port": "5060",
                "voicemail": "0/1/4",
                "addresses": [],
            }],
        )
        self.assertTrue(session.closed)

    async def test_legacy_mib_profile_maps_the_ucm63xx_download_layout(self) -> None:
        class LegacySession(FakeSession):
            async def get(self, oids: list[str]):
                if (
                    len(oids) == 2
                    and oids[0].startswith("1.3.6.1.4.1.22736.2")
                    and oids[1].startswith(LEGACY_ENTERPRISE)
                ):
                    return [
                        (ObjectIdentifier(oids[0]), NoSuchObject()),
                        varbind(oids[1], "UCM6302A"),
                    ]
                values = {
                    ".1.1.0": 120,
                    ".2.1.0": "UCM6302A",
                    ".2.3.0": "1.0.33.30",
                    ".2.8.0": "4%",
                    ".2.9.0": "2",
                    ".2.10.0": "cairo-ucm",
                    ".3.3.0": "10.9.8.10",
                }
                return [
                    varbind(oid, next((value for suffix, value in values.items() if oid.endswith(suffix)), ""))
                    for oid in oids
                ]

            async def walk(self, oid: str, _max_rows: int):
                if oid == f"{LEGACY_ENTERPRISE}.4.1.1":
                    return [
                        varbind(f"{oid}.1.1", 1),
                        varbind(f"{oid}.2.1", "6000"),
                        varbind(f"{oid}.3.1", "In Use"),
                        varbind(f"{oid}.4.1", "0/1/4"),
                        varbind(f"{oid}.5.1", "SIP"),
                    ]
                if oid == f"{LEGACY_ENTERPRISE}.5.1.1":
                    return [
                        varbind(f"{oid}.1.4", 4),
                        varbind(f"{oid}.2.4", "JED"),
                        varbind(f"{oid}.4.4", "Available"),
                    ]
                return []

        session = LegacySession()
        with patch("services.scripts.ucm_snmp.SnmpSession.open", AsyncMock(return_value=session)):
            result = await UcmSnmpClient(self.record, self.config, 5).system()

        self.assertEqual(result["model"], "UCM6302A")
        self.assertEqual(result["firmwareVersion"], "1.0.33.30")
        self.assertEqual(result["averageCpuLoad"], "4%")
        self.assertEqual(result["calls"]["concurrent"], 2)
        self.assertEqual(result["lan"]["ipAddress"], "10.9.8.10")
        self.assertEqual(result["trunks"][0]["status"], "Available")

        extension_session = LegacySession()
        with patch("services.scripts.ucm_snmp.SnmpSession.open", AsyncMock(return_value=extension_session)):
            extensions = await UcmSnmpClient(self.record, self.config, 5).extensions()
        self.assertEqual(extensions[0]["extension"], "6000")
        self.assertEqual(extensions[0]["state"], "in-use")
        self.assertIsNone(extensions[0]["port"])

    async def test_missing_supported_ucm_mib_is_not_reported_as_success(self) -> None:
        class StandardMibOnlySession(FakeSession):
            async def get(self, oids: list[str]):
                return [(ObjectIdentifier(oid), NoSuchObject()) for oid in oids]

        session = StandardMibOnlySession()
        with patch("services.scripts.ucm_snmp.SnmpSession.open", AsyncMock(return_value=session)):
            with self.assertRaisesRegex(RuntimeError, "no supported Grandstream UCM MIB tree"):
                await UcmSnmpClient(self.record, self.config, 5).system()
        self.assertTrue(session.closed)

    def test_legacy_api_record_only_contributes_its_host(self) -> None:
        legacy = connection_record({
            "id": "ucm-a",
            "endpoint": "https://10.9.8.10:8089/api",
            "apiUsername": "old-user",
            "password": "old-secret",
        })
        self.assertEqual(legacy["host"], "10.9.8.10")
        self.assertEqual(legacy["port"], 161)
        self.assertNotIn("community", legacy)

    def test_extension_state_accepts_common_grandstream_spellings(self) -> None:
        self.assertEqual(extension_state("Idle"), "idle")
        self.assertEqual(extension_state("In Call"), "in-use")
        self.assertEqual(extension_state("Out of Service"), "unavailable")
        self.assertEqual(extension_state("something-new"), "unknown")


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

from urllib.parse import urlparse

from services.scripts.snmp_client import SnmpSession, number, rendered_value


ENTERPRISE = "1.3.6.1.4.1.22736.2"

CALL_OIDS = {
    "total": f"{ENTERPRISE}.1.1.0",
    "internal": f"{ENTERPRISE}.1.2.0",
    "outbound": f"{ENTERPRISE}.1.3.0",
    "inbound": f"{ENTERPRISE}.1.4.0",
    "answered": f"{ENTERPRISE}.1.5.0",
    "failed": f"{ENTERPRISE}.1.6.0",
    "busy": f"{ENTERPRISE}.1.7.0",
    "unanswered": f"{ENTERPRISE}.1.8.0",
}

SYSTEM_OIDS = {
    "model": f"{ENTERPRISE}.2.1.0",
    "hardwareVersion": f"{ENTERPRISE}.2.2.0",
    "firmwareVersion": f"{ENTERPRISE}.2.3.0",
    "serialNumber": f"{ENTERPRISE}.2.4.0",
    "uptime": f"{ENTERPRISE}.2.5.0",
    "diskUsage": f"{ENTERPRISE}.2.6.0",
    "memoryUsage": f"{ENTERPRISE}.2.7.0",
    "concurrent": f"{ENTERPRISE}.2.8.0",
    "averageCpuLoad": f"{ENTERPRISE}.2.9.0",
    "asteriskStatus": f"{ENTERPRISE}.2.10.0",
    "cpuTopProcesses": f"{ENTERPRISE}.2.11.0",
    "memoryTopProcesses": f"{ENTERPRISE}.2.12.0",
}

NETWORK_OIDS = {
    "hostName": f"{ENTERPRISE}.3.1.0",
    "lanStatus": f"{ENTERPRISE}.3.2.0",
    "lanName": f"{ENTERPRISE}.3.3.0",
    "lanMac": f"{ENTERPRISE}.3.4.0",
    "lanIpAddress": f"{ENTERPRISE}.3.5.0",
    "lanSubnetMask": f"{ENTERPRISE}.3.6.0",
    "lanGateway": f"{ENTERPRISE}.3.7.0",
    "lanConnectionType": f"{ENTERPRISE}.3.8.0",
    "lanPrimaryDns": f"{ENTERPRISE}.3.9.0",
    "lanSecondaryDns": f"{ENTERPRISE}.3.10.0",
    "wanStatus": f"{ENTERPRISE}.3.11.0",
    "wanName": f"{ENTERPRISE}.3.12.0",
    "wanMac": f"{ENTERPRISE}.3.13.0",
    "wanIpAddress": f"{ENTERPRISE}.3.14.0",
    "wanSubnetMask": f"{ENTERPRISE}.3.15.0",
    "wanGateway": f"{ENTERPRISE}.3.16.0",
    "wanConnectionType": f"{ENTERPRISE}.3.17.0",
    "wanPrimaryDns": f"{ENTERPRISE}.3.18.0",
    "wanSecondaryDns": f"{ENTERPRISE}.3.19.0",
}

EXTENSION_TABLE = f"{ENTERPRISE}.4.1.1"
TRUNK_TABLE = f"{ENTERPRISE}.5.1.1"
ATTACK_TABLE = f"{ENTERPRISE}.6.1.1"


def connection_record(record: dict[str, object]) -> dict[str, object]:
    """Normalize records created before UCM monitoring moved from HTTPS to SNMP."""
    if record.get("host"):
        return record
    endpoint = str(record.get("endpoint") or "")
    return {**record, "host": urlparse(endpoint).hostname or "", "port": 161, "version": "2c"}


def extension_state(status: str | None) -> str:
    normalized = "".join(character for character in (status or "").lower() if character.isalnum())
    return {
        "idle": "idle",
        "available": "idle",
        "registered": "idle",
        "inuse": "in-use",
        "incall": "in-use",
        "active": "in-use",
        "talking": "in-use",
        "busy": "busy",
        "ring": "ringing",
        "ringing": "ringing",
        "unavailable": "unavailable",
        "offline": "unavailable",
        "unregistered": "unavailable",
        "disabled": "unavailable",
        "outofservice": "unavailable",
    }.get(normalized, "unknown")


def table_rows(varbinds, base_oid: str, columns: dict[int, str]) -> list[dict[str, object]]:
    prefix = tuple(int(part) for part in base_oid.split("."))
    rows: dict[str, dict[str, object]] = {}
    for oid, raw_value in varbinds:
        parts = tuple(int(part) for part in oid.prettyPrint().split("."))
        if parts[: len(prefix)] != prefix or len(parts) < len(prefix) + 2:
            continue
        column = columns.get(parts[len(prefix)])
        if not column:
            continue
        index = ".".join(str(part) for part in parts[len(prefix) + 1 :])
        rows.setdefault(index, {"_index": index})[column] = rendered_value(raw_value)
    return [rows[key] for key in sorted(rows, key=index_sort_key)]


def index_sort_key(value: str) -> tuple[int, ...]:
    return tuple(int(part) for part in value.split("."))


def text(value: object) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, (int, float)):
        return str(value)
    return None


def integer(value: object) -> int | None:
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            return None
    return None


class UcmSnmpClient:
    """Read-only Grandstream UCM MIB adapter used by both UCM collectors."""

    def __init__(self, record: dict[str, object], config: dict[str, object], timeout_seconds: int):
        self.record = connection_record(record)
        self.config = config
        self.timeout_seconds = timeout_seconds
        self.id = str(record["id"])

    async def system(self) -> dict[str, object]:
        session = await SnmpSession.open(
            self.record,
            self.config,
            timeout_seconds=self.timeout_seconds,
            retries=number(self.config, "retries", 1),
        )
        try:
            values = await self._scalars(session, {**CALL_OIDS, **SYSTEM_OIDS, **NETWORK_OIDS})
            trunks = table_rows(
                await session.walk(TRUNK_TABLE, number(self.config, "walkMaxRows", 5000) * 7),
                TRUNK_TABLE,
                {1: "id", 2: "name", 3: "type", 4: "port", 5: "status", 6: "host", 7: "username"},
            )
            attacks = table_rows(
                await session.walk(ATTACK_TABLE, number(self.config, "walkMaxRows", 5000) * 5),
                ATTACK_TABLE,
                {1: "id", 2: "at", 3: "port", 4: "ipAddress", 5: "protocol"},
            )
            return {
                "hostName": text(values.get("hostName")),
                "model": text(values.get("model")),
                "hardwareVersion": text(values.get("hardwareVersion")),
                "firmwareVersion": text(values.get("firmwareVersion")),
                "serialNumber": text(values.get("serialNumber")),
                "uptime": text(values.get("uptime")),
                "diskUsage": text(values.get("diskUsage")),
                "memoryUsage": text(values.get("memoryUsage")),
                "averageCpuLoad": text(values.get("averageCpuLoad")),
                "asteriskStatus": text(values.get("asteriskStatus")),
                "cpuTopProcesses": text(values.get("cpuTopProcesses")),
                "memoryTopProcesses": text(values.get("memoryTopProcesses")),
                "calls": {
                    **{key: integer(values.get(key)) for key in CALL_OIDS},
                    "concurrent": integer(values.get("concurrent")),
                },
                "lan": self._network(values, "lan"),
                "wan": self._network(values, "wan"),
                "trunks": [
                    {
                        "ucmId": self.id,
                        "id": text(item.get("id")) or str(item["_index"]),
                        "name": text(item.get("name")) or "Unnamed trunk",
                        "host": text(item.get("host")),
                        "type": text(item.get("type")) or "unknown",
                        "port": text(item.get("port")),
                        "status": text(item.get("status")),
                        "username": text(item.get("username")),
                    }
                    for item in trunks
                ],
                "attacks": [
                    {
                        "id": text(item.get("id")) or str(item["_index"]),
                        "at": text(item.get("at")),
                        "port": text(item.get("port")),
                        "ipAddress": text(item.get("ipAddress")),
                        "protocol": text(item.get("protocol")),
                    }
                    for item in attacks
                ],
            }
        finally:
            session.close()

    async def extensions(self) -> list[dict[str, object]]:
        session = await SnmpSession.open(
            self.record,
            self.config,
            timeout_seconds=self.timeout_seconds,
            retries=number(self.config, "retries", 1),
        )
        try:
            rows = table_rows(
                await session.walk(EXTENSION_TABLE, number(self.config, "walkMaxRows", 5000) * 6),
                EXTENSION_TABLE,
                {1: "id", 2: "port", 3: "extension", 4: "status", 5: "voicemail", 6: "type"},
            )
            output = []
            for item in rows:
                state = extension_state(text(item.get("status")))
                output.append(
                    {
                        "ucmId": self.id,
                        "extension": text(item.get("extension")) or str(item["_index"]),
                        "name": None,
                        "accountType": text(item.get("type")) or "Unknown endpoint",
                        "state": state,
                        "registered": None if state == "unknown" else state != "unavailable",
                        "port": text(item.get("port")),
                        "voicemail": text(item.get("voicemail")),
                        "addresses": [],
                    }
                )
            return output
        finally:
            session.close()

    async def _scalars(self, session: SnmpSession, definitions: dict[str, str]) -> dict[str, object]:
        pairs = list(definitions.items())
        output: dict[str, object] = {}
        for start in range(0, len(pairs), 10):
            chunk = pairs[start : start + 10]
            varbinds = await session.get([oid for _key, oid in chunk])
            for (key, _oid), varbind in zip(chunk, varbinds):
                if varbind[1].__class__.__name__ not in {"NoSuchInstance", "NoSuchObject", "EndOfMibView"}:
                    output[key] = rendered_value(varbind[1])
        return output

    @staticmethod
    def _network(values: dict[str, object], prefix: str) -> dict[str, object]:
        return {
            "status": text(values.get(f"{prefix}Status")),
            "name": text(values.get(f"{prefix}Name")),
            "mac": text(values.get(f"{prefix}Mac")),
            "ipAddress": text(values.get(f"{prefix}IpAddress")),
            "subnetMask": text(values.get(f"{prefix}SubnetMask")),
            "gateway": text(values.get(f"{prefix}Gateway")),
            "connectionType": text(values.get(f"{prefix}ConnectionType")),
            "primaryDns": text(values.get(f"{prefix}PrimaryDns")),
            "secondaryDns": text(values.get(f"{prefix}SecondaryDns")),
        }

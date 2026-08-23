from __future__ import annotations

import asyncio
from collections.abc import Iterable

from services.data_plane import decrypt_secret


def number(config: dict[str, object], key: str, fallback: int) -> int:
    value = config.get(key)
    return int(value) if isinstance(value, (int, float)) else fallback


def rendered_value(value) -> str | int | None:
    type_name = value.__class__.__name__
    if type_name in {
        "Integer", "Integer32", "Counter32", "Counter64", "Gauge32", "Unsigned32", "TimeTicks",
    }:
        return int(value)
    if type_name == "OctetString":
        raw = bytes(value.asOctets())
        try:
            text = raw.decode("utf-8")
            if all(character in "\t\r\n" or 32 <= ord(character) <= 126 for character in text):
                return text
        except UnicodeDecodeError:
            pass
        return ":".join(f"{byte:02x}" for byte in raw)
    text = value.prettyPrint()
    return text if text else None


def wire_varbind(varbind) -> dict[str, object]:
    return {
        "oid": varbind[0].prettyPrint(),
        "value": rendered_value(varbind[1]),
        "type": varbind[1].__class__.__name__,
    }


class SnmpSession:
    """Authenticated SNMP transport shared by generic and UCM collectors."""

    def __init__(self, snmp, engine, auth, transport, context):
        self.snmp = snmp
        self.engine = engine
        self.auth = auth
        self.transport = transport
        self.context = context

    @classmethod
    async def open(
        cls,
        record: dict[str, object],
        config: dict[str, object],
        *,
        timeout_seconds: int | None = None,
        retries: int | None = None,
    ) -> "SnmpSession":
        try:
            from pysnmp.hlapi.v3arch import asyncio as snmp
        except ImportError as error:
            raise RuntimeError(
                "SNMP collection needs pysnmp. Run: pip install -r services/requirements.txt"
            ) from error

        version = str(record.get("version") or config.get("defaultVersion") or "2c")
        if version == "3":
            security_name = str(record.get("securityName") or "")
            security_level = str(record.get("securityLevel") or "authNoPriv")
            auth_key = decrypt_secret(record.get("authKey"))
            priv_key = decrypt_secret(record.get("privKey"))
            if not security_name:
                raise RuntimeError("SNMPv3 needs a security (user) name")
            if security_level != "noAuthNoPriv" and not auth_key:
                raise RuntimeError("SNMPv3 authentication is selected but no authentication key is stored")
            if security_level == "authPriv" and not priv_key:
                raise RuntimeError("SNMPv3 privacy is selected but no privacy key is stored")
            auth_protocols = {
                "md5": snmp.usmHMACMD5AuthProtocol,
                "sha": snmp.usmHMACSHAAuthProtocol,
                "sha224": snmp.usmHMAC128SHA224AuthProtocol,
                "sha256": snmp.usmHMAC192SHA256AuthProtocol,
                "sha384": snmp.usmHMAC256SHA384AuthProtocol,
                "sha512": snmp.usmHMAC384SHA512AuthProtocol,
            }
            priv_protocols = {
                "des": snmp.usmDESPrivProtocol,
                "aes": snmp.usmAesCfb128Protocol,
                "aes256b": snmp.usmAesBlumenthalCfb256Protocol,
                "aes256r": snmp.usmAesCfb256Protocol,
            }
            auth = snmp.UsmUserData(
                security_name,
                authKey=auth_key if security_level != "noAuthNoPriv" else None,
                privKey=priv_key if security_level == "authPriv" else None,
                authProtocol=(
                    auth_protocols.get(str(record.get("authProtocol")), snmp.usmHMACSHAAuthProtocol)
                    if security_level != "noAuthNoPriv"
                    else None
                ),
                privProtocol=(
                    priv_protocols.get(str(record.get("privProtocol")), snmp.usmAesCfb128Protocol)
                    if security_level == "authPriv"
                    else None
                ),
            )
        else:
            community = decrypt_secret(record.get("community")) or config.get("defaultCommunity")
            if not community:
                raise RuntimeError("No SNMP community string is stored and no default is configured")
            auth = snmp.CommunityData("noc-portal", str(community), mpModel=0 if version == "1" else 1)

        engine = snmp.SnmpEngine()
        transport = await snmp.UdpTransportTarget.create(
            (str(record["host"]), int(record.get("port") or 161)),
            timeout=timeout_seconds if timeout_seconds is not None else number(config, "timeoutSeconds", 5),
            retries=retries if retries is not None else number(config, "retries", 1),
        )
        return cls(snmp, engine, auth, transport, snmp.ContextData())

    async def get(self, oids: list[str]):
        indication, status, index, varbinds = await self.snmp.get_cmd(
            self.engine,
            self.auth,
            self.transport,
            self.context,
            *(self.snmp.ObjectType(self.snmp.ObjectIdentity(oid)) for oid in oids),
            lookupMib=False,
        )
        if indication:
            raise RuntimeError(str(indication))
        if status:
            position = int(index) - 1 if index else 0
            oid = varbinds[position][0].prettyPrint() if varbinds else "request"
            raise RuntimeError(f"{status.prettyPrint()} at {oid}")
        return list(varbinds)

    async def walk(self, oid: str, max_rows: int):
        varbinds = []
        async for indication, status, _index, batch in self.snmp.walk_cmd(
            self.engine,
            self.auth,
            self.transport,
            self.context,
            self.snmp.ObjectType(self.snmp.ObjectIdentity(oid)),
            lookupMib=False,
            lexicographicMode=False,
            maxRows=max_rows,
        ):
            if indication:
                raise RuntimeError(str(indication))
            if status:
                raise RuntimeError(status.prettyPrint())
            varbinds.extend(batch)
        return varbinds

    def close(self) -> None:
        self.engine.close_dispatcher()


async def map_concurrently(records: Iterable[dict[str, object]], limit: int, worker) -> None:
    semaphore = asyncio.Semaphore(max(1, limit))

    async def guarded(record: dict[str, object]) -> None:
        async with semaphore:
            await worker(record)

    await asyncio.gather(*(guarded(record) for record in records))

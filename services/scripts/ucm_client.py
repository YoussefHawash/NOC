from __future__ import annotations

import asyncio
import hashlib
import json
import ssl
import time
import urllib.error
import urllib.request
from typing import Iterable


def _text(value: object) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, (int, float)):
        return str(value)
    return None


def _items(value: object) -> list[dict[str, object]]:
    return [dict(item) for item in value] if isinstance(value, list) else []


def extension_state(status: str | None, out_of_service: str | None) -> str:
    if out_of_service and out_of_service.lower() == "yes":
        return "unavailable"
    return {
        "idle": "idle",
        "inuse": "in-use",
        "busy": "busy",
        "ringing": "ringing",
        "unavailable": "unavailable",
    }.get((status or "").lower().replace(" ", ""), "unknown")


class UcmClient:
    def __init__(self, record: dict[str, object], password: str, timeout_seconds: float):
        self.id = str(record["id"])
        self.endpoint = str(record["endpoint"])
        self.username = str(record["apiUsername"])
        self.password = password
        self.timeout_seconds = timeout_seconds
        self.verify_tls = bool(record.get("verifyTls", True))
        self.cookie: str | None = None

    async def login(self) -> None:
        challenge = await self.post({"action": "challenge", "user": self.username, "version": "1.0"})
        challenge_value = _text(challenge.get("challenge"))
        if not challenge_value:
            raise RuntimeError("UCM challenge response did not include a challenge")
        token = hashlib.md5(f"{challenge_value}{self.password}".encode(), usedforsecurity=False).hexdigest()
        login = await self.post({"action": "login", "user": self.username, "token": token})
        self.cookie = _text(login.get("cookie"))
        if not self.cookie:
            raise RuntimeError("UCM login failed: no session cookie returned")

    async def system(self) -> dict[str, object]:
        system, general, trunks = await asyncio.gather(
            self.post({"action": "getSystemStatus", "cookie": self.cookie}),
            self.post({"action": "getSystemGeneralStatus", "cookie": self.cookie}),
            self.post(
                {
                    "action": "listVoIPTrunk",
                    "cookie": self.cookie,
                    "options": "trunk_index,trunk_name,host,trunk_type,username,trunks.out_of_service",
                }
            ),
        )
        return {
            "model": _text(general.get("product-model")),
            "firmwareVersion": _text(general.get("prog-version")) or _text(general.get("base-version")),
            "serialNumber": _text(system.get("serial-number")),
            "uptime": _text(system.get("up-time")),
            "systemTime": _text(system.get("system-time")),
            "trunks": [
                {
                    "ucmId": self.id,
                    "id": _text(item.get("trunk_index")) or "unknown",
                    "name": _text(item.get("trunk_name")) or "Unnamed trunk",
                    "host": _text(item.get("host")),
                    "type": _text(item.get("trunk_type")) or "unknown",
                }
                for item in _items(trunks.get("voip_trunk"))
            ],
        }

    async def extensions(self) -> list[dict[str, object]]:
        accounts = await self.post(
            {
                "action": "listAccount",
                "cookie": self.cookie,
                "options": "extension,account_type,fullname,out_of_service,status,addr",
                "sidx": "extension",
                "sord": "asc",
            }
        )
        return [
            {
                "ucmId": self.id,
                "extension": _text(item.get("extension")) or "—",
                "name": _text(item.get("fullname")),
                "accountType": _text(item.get("account_type")) or "Unknown endpoint",
                "state": extension_state(_text(item.get("status")), _text(item.get("out_of_service"))),
                "addresses": [
                    address.strip()
                    for address in ((_text(item.get("addr")) or "").split(","))
                    if address.strip() and address.strip() != "-"
                ],
            }
            for item in _items(accounts.get("account"))
        ]

    async def post(self, request: dict[str, object]) -> dict[str, object]:
        return await asyncio.to_thread(self._post_sync, request)

    def _post_sync(self, request: dict[str, object]) -> dict[str, object]:
        payload = json.dumps({"request": request}).encode()
        ssl_context = None
        if self.endpoint.lower().startswith("https:") and not self.verify_tls:
            ssl_context = ssl._create_unverified_context()
        http_request = urllib.request.Request(
            self.endpoint,
            data=payload,
            method="POST",
            headers={"content-type": "application/json;charset=UTF-8", "connection": "close"},
        )
        try:
            with urllib.request.urlopen(
                http_request,
                timeout=self.timeout_seconds,
                context=ssl_context,
            ) as response:
                envelope = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"UCM answered with HTTP {error.code}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(str(error.reason)) from error
        except TimeoutError as error:
            raise RuntimeError(f"UCM request timed out after {self.timeout_seconds:g}s") from error
        except json.JSONDecodeError as error:
            raise RuntimeError("UCM returned invalid JSON") from error
        if envelope.get("status") != 0:
            raise RuntimeError(f"UCM API returned status {envelope.get('status', 'unknown')}")
        response = envelope.get("response")
        return dict(response) if isinstance(response, dict) else {}


async def map_concurrently(
    records: Iterable[dict[str, object]],
    limit: int,
    worker,
) -> None:
    semaphore = asyncio.Semaphore(max(1, limit))

    async def guarded(record: dict[str, object]) -> None:
        async with semaphore:
            await worker(record)

    await asyncio.gather(*(guarded(record) for record in records))

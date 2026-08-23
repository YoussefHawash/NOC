from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from pathlib import Path

from services.data_plane import DataPlane


async def run_collection(collector: Callable[[DataPlane], Awaitable[dict[str, object]]]) -> None:
    data = DataPlane(Path(__file__).resolve().parents[2])
    try:
        result = await collector(data)
        print(f"NOC_SERVICE_RESULT={json.dumps(result, separators=(',', ':'))}")
    finally:
        data.close()


def main(collector: Callable[[DataPlane], Awaitable[dict[str, object]]]) -> None:
    asyncio.run(run_collection(collector))

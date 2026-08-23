from __future__ import annotations

from dataclasses import dataclass
from typing import Awaitable, Callable, Protocol


class ServiceContext(Protocol):
    async def inventory_counts(self) -> dict[str, int]: ...

    async def collector_freshness(self) -> dict[str, object]: ...

    async def database_health(self) -> dict[str, object]: ...

    async def run_python_module(self, module: str) -> dict[str, object]: ...


Collect = Callable[[ServiceContext], Awaitable[dict[str, object]]]


@dataclass(frozen=True)
class ServiceSpec:
    id: str
    name: str
    description: str
    script: str
    interval_seconds: int
    timeout_seconds: int
    collect: Collect
    execution_mode: str = "scheduled"

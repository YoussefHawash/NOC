from __future__ import annotations

import asyncio
import logging
import os
import signal
import time
from datetime import datetime, timezone
from pathlib import Path

from services.catalog import SERVICES
from services.models import ServiceSpec
from services.store import ServiceContext, Store, create_store


LOGGER = logging.getLogger("noc.services")


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ.setdefault(key, value)


def due(service: dict[str, object]) -> bool:
    next_run = service.get("nextRunAt")
    if not isinstance(next_run, (str, datetime)):
        return True
    if isinstance(next_run, str):
        try:
            next_run = datetime.fromisoformat(next_run.replace("Z", "+00:00"))
        except ValueError:
            LOGGER.warning(
                "Invalid nextRunAt value for service %s: %r",
                service.get("id"),
                next_run,
            )
            return True

    # PostgreSQL TIMESTAMP columns may be returned without timezone metadata.
    # The schema stores UTC, so normalize both naive and aware values before
    # comparing them with the runner's UTC clock.
    if next_run.tzinfo is None:
        next_run = next_run.replace(tzinfo=timezone.utc)
    else:
        next_run = next_run.astimezone(timezone.utc)
    return next_run <= datetime.now(timezone.utc)


class Runner:
    def __init__(self, store: Store):
        self._store = store
        self._context = ServiceContext(store, Path(__file__).resolve().parent.parent)
        self._specs = {service.id: service for service in SERVICES}
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._manual_commands: dict[str, str] = {}
        self._stop = asyncio.Event()

    def stop(self) -> None:
        self._stop.set()

    async def run(self) -> None:
        await asyncio.to_thread(self._store.sync, SERVICES)
        LOGGER.info("runner started with %s services", len(SERVICES))
        while not self._stop.is_set():
            await self._tick()
            try:
                # A fast service (notably live UCM extension state) may run once
                # per second. Keep scheduler jitter well below that cadence.
                await asyncio.wait_for(self._stop.wait(), timeout=0.2)
            except TimeoutError:
                pass
        if self._tasks:
            await asyncio.gather(*self._tasks.values(), return_exceptions=True)

    async def _tick(self) -> None:
        services = await asyncio.to_thread(self._store.services)
        for service in services:
            service_id = str(service["id"])
            await asyncio.to_thread(self._store.heartbeat, service_id)

        commands = await asyncio.to_thread(self._store.claim_commands)
        self._manual_commands.update(
            {command["serviceId"]: command["id"] for command in commands}
        )
        for service in services:
            service_id = str(service["id"])
            if not bool(service.get("enabled")) or service_id in self._tasks:
                continue
            command_id = self._manual_commands.get(service_id)
            if command_id is None and (
                service.get("executionMode", "scheduled") != "scheduled" or not due(service)
            ):
                continue
            spec = self._specs.get(service_id)
            if not spec:
                LOGGER.error("no script registered for service %s", service_id)
                continue
            task = asyncio.create_task(
                self._run_one(spec, service, command_id), name=f"service:{service_id}"
            )
            self._tasks[service_id] = task
            if command_id:
                self._manual_commands.pop(service_id, None)
            task.add_done_callback(lambda _task, key=service_id: self._tasks.pop(key, None))

    async def _run_one(
        self,
        spec: ServiceSpec,
        service: dict[str, object],
        command_id: str | None,
    ) -> None:
        trigger = "manual" if command_id else "scheduled"
        started_at = time.monotonic()
        run_id = await asyncio.to_thread(self._store.start_run, spec.id, trigger)
        result: dict[str, object] | None = None
        error: str | None = None
        try:
            timeout = int(service.get("timeoutSeconds", spec.timeout_seconds))
            result = await asyncio.wait_for(spec.collect(self._context), timeout=timeout)
        except TimeoutError:
            error = f"Service exceeded its {service.get('timeoutSeconds', spec.timeout_seconds)}s timeout"
        except Exception as exception:
            LOGGER.exception("service %s failed", spec.id)
            error = str(exception) or exception.__class__.__name__
        await asyncio.to_thread(
            self._store.finish_run,
            spec.id,
            run_id,
            command_id,
            int(service.get("intervalSeconds", spec.interval_seconds)),
            result,
            error,
            started_at,
        )


async def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    repo_root = Path(__file__).resolve().parent.parent
    load_dotenv(repo_root / ".env")
    runner = Runner(create_store(repo_root))
    loop = asyncio.get_running_loop()
    for signum in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(signum, runner.stop)
    await runner.run()


if __name__ == "__main__":
    asyncio.run(main())

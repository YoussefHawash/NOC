from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from abc import ABC, abstractmethod
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from services.models import ServiceSpec


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class Store(ABC):
    @abstractmethod
    def sync(self, specs: tuple[ServiceSpec, ...]) -> None: ...

    @abstractmethod
    def services(self) -> list[dict[str, object]]: ...

    @abstractmethod
    def heartbeat(self, service_id: str) -> None: ...

    @abstractmethod
    def claim_commands(self) -> list[dict[str, str]]: ...

    @abstractmethod
    def start_run(self, service_id: str, trigger: str) -> str: ...

    @abstractmethod
    def finish_run(
        self,
        service_id: str,
        run_id: str,
        command_id: str | None,
        interval_seconds: int,
        result: dict[str, object] | None,
        error: str | None,
        started_at: float,
    ) -> None: ...

    @abstractmethod
    def inventory_counts(self) -> dict[str, int]: ...

    @abstractmethod
    def collector_freshness(self) -> dict[str, object]: ...

    @abstractmethod
    def database_health(self) -> dict[str, object]: ...


class ServiceContext:
    def __init__(self, store: Store, repo_root: Path | None = None):
        self._store = store
        self._repo_root = repo_root or Path(__file__).resolve().parent.parent

    async def inventory_counts(self) -> dict[str, int]:
        return await asyncio.to_thread(self._store.inventory_counts)

    async def collector_freshness(self) -> dict[str, object]:
        return await asyncio.to_thread(self._store.collector_freshness)

    async def database_health(self) -> dict[str, object]:
        return await asyncio.to_thread(self._store.database_health)

    async def run_python_module(self, module: str) -> dict[str, object]:
        """Run one pure-Python collector outside the runner and parse its result."""
        def execute() -> dict[str, object]:
            completed = subprocess.run(
                [sys.executable, "-m", module],
                cwd=self._repo_root,
                capture_output=True,
                text=True,
                check=False,
            )
            if completed.returncode != 0:
                detail = completed.stderr.strip() or completed.stdout.strip()
                raise RuntimeError(detail or f"{module} exited with code {completed.returncode}")
            for line in reversed(completed.stdout.splitlines()):
                if line.startswith("NOC_SERVICE_RESULT="):
                    result = json.loads(line.removeprefix("NOC_SERVICE_RESULT="))
                    if not isinstance(result, dict):
                        raise RuntimeError(f"{module} returned a non-object result")
                    return result
            raise RuntimeError(f"{module} did not emit a service result")

        return await asyncio.to_thread(execute)


class PostgresStore(Store):
    def __init__(self, database_url: str):
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as error:
            raise RuntimeError(
                "PostgreSQL mode needs psycopg. Run: pip install -r services/requirements.txt"
            ) from error
        self._connection = psycopg.connect(database_url, autocommit=True, row_factory=dict_row)
        # asyncio.to_thread() may dispatch several service operations at once.
        # Psycopg cursors on one connection share transaction state, so every
        # use of this connection must be serialized as one critical section.
        self._db_lock = threading.RLock()

    @contextmanager
    def _cursor(self) -> Iterator[object]:
        with self._db_lock:
            with self._connection.cursor() as cursor:
                yield cursor

    def sync(self, specs: tuple[ServiceSpec, ...]) -> None:
        with self._cursor() as cursor:
            for spec in specs:
                cursor.execute(
                    '''
                    INSERT INTO service_definitions
                      (id, name, description, script, enabled, "executionMode", "intervalSeconds", "timeoutSeconds",
                       status, "updatedAt")
                    VALUES (%s, %s, %s, %s, true, %s, %s, %s, 'idle', NOW())
                    ON CONFLICT (id) DO UPDATE SET
                      name = EXCLUDED.name,
                      description = EXCLUDED.description,
                      script = EXCLUDED.script,
                      "timeoutSeconds" = EXCLUDED."timeoutSeconds"
                    ''',
                    (
                        spec.id,
                        spec.name,
                        spec.description,
                        spec.script,
                        spec.execution_mode,
                        spec.interval_seconds,
                        spec.timeout_seconds,
                    ),
                )
            cursor.execute(
                'DELETE FROM service_definitions WHERE NOT (id = ANY(%s))',
                ([spec.id for spec in specs],),
            )

    def services(self) -> list[dict[str, object]]:
        with self._cursor() as cursor:
            cursor.execute(
                'SELECT id, enabled, "executionMode", "intervalSeconds", "timeoutSeconds", "nextRunAt" '
                'FROM service_definitions ORDER BY id'
            )
            return list(cursor.fetchall())

    def heartbeat(self, service_id: str) -> None:
        with self._cursor() as cursor:
            cursor.execute(
                '''UPDATE service_definitions
                   SET "lastHeartbeatAt" = NOW(),
                       status = CASE
                         WHEN enabled AND status = 'disabled' THEN 'idle'
                         WHEN enabled THEN status
                         ELSE 'disabled'
                       END
                   WHERE id = %s''',
                (service_id,),
            )

    def claim_commands(self) -> list[dict[str, str]]:
        with self._db_lock:
            with self._connection.transaction():
                with self._connection.cursor() as cursor:
                    cursor.execute(
                        '''
                        SELECT command.id, command."serviceId"
                        FROM service_commands command
                        JOIN service_definitions service ON service.id = command."serviceId"
                        WHERE command.status = 'pending' AND service.enabled = true
                        ORDER BY command."requestedAt"
                        FOR UPDATE OF command SKIP LOCKED
                        '''
                    )
                    commands = list(cursor.fetchall())
                    if commands:
                        cursor.execute(
                            'UPDATE service_commands SET status = \'claimed\', "claimedAt" = NOW() '
                            'WHERE id = ANY(%s)',
                            ([command["id"] for command in commands],),
                        )
                    return commands

    def start_run(self, service_id: str, trigger: str) -> str:
        run_id = str(uuid.uuid4())
        with self._cursor() as cursor:
            cursor.execute(
                '''INSERT INTO service_runs
                   (id, "serviceId", trigger, status, "startedAt")
                   VALUES (%s, %s, %s, 'running', NOW())''',
                (run_id, service_id, trigger),
            )
            cursor.execute(
                '''UPDATE service_definitions
                   SET status = 'running', "lastStartedAt" = NOW(), "lastError" = NULL
                   WHERE id = %s''',
                (service_id,),
            )
        return run_id

    def finish_run(
        self,
        service_id: str,
        run_id: str,
        command_id: str | None,
        interval_seconds: int,
        result: dict[str, object] | None,
        error: str | None,
        started_at: float,
    ) -> None:
        status = "failed" if error else "succeeded"
        duration_ms = round((time.monotonic() - started_at) * 1000)
        with self._db_lock:
            with self._connection.transaction():
                with self._connection.cursor() as cursor:
                    cursor.execute(
                        '''UPDATE service_runs SET status = %s, "finishedAt" = NOW(),
                           "durationMs" = %s, result = %s::jsonb, error = %s WHERE id = %s''',
                        (
                            status,
                            duration_ms,
                            json.dumps(result) if result is not None else None,
                            error,
                            run_id,
                        ),
                    )
                    cursor.execute(
                        '''UPDATE service_definitions SET status = %s, "lastFinishedAt" = NOW(),
                           "nextRunAt" = CASE WHEN "executionMode" = 'scheduled'
                             THEN GREATEST("lastStartedAt" + (%s * INTERVAL '1 second'), NOW())
                             ELSE NULL END,
                           "lastResult" = %s::jsonb,
                           "lastError" = %s WHERE id = %s''',
                        (
                            status,
                            interval_seconds,
                            json.dumps(result) if result is not None else None,
                            error,
                            service_id,
                        ),
                    )
                    if command_id:
                        cursor.execute(
                            '''UPDATE service_commands SET status = 'completed', "completedAt" = NOW()
                               WHERE id = %s''',
                            (command_id,),
                        )
                    cursor.execute(
                        '''DELETE FROM service_runs WHERE id IN (
                             SELECT id FROM service_runs WHERE "serviceId" = %s
                             ORDER BY "startedAt" DESC OFFSET 100
                           )''',
                        (service_id,),
                    )

    def inventory_counts(self) -> dict[str, int]:
        tables = {
            "branches": "branches",
            "tunnels": "tunnels",
            "ucmAppliances": "ucm_appliances",
            "snmpDevices": "snmp_devices",
        }
        counts: dict[str, int] = {}
        with self._cursor() as cursor:
            for key, table in tables.items():
                cursor.execute(f'SELECT COUNT(*) AS count FROM "{table}"')
                counts[key] = int(cursor.fetchone()["count"])
        return counts

    def collector_freshness(self) -> dict[str, object]:
        with self._cursor() as cursor:
            cursor.execute(
                '''SELECT namespace, MAX(at) AS "latestAt", COUNT(*) AS subjects
                   FROM collector_snapshots GROUP BY namespace ORDER BY namespace'''
            )
            collectors = [
                {
                    "namespace": row["namespace"],
                    "latestAt": row["latestAt"].isoformat().replace("+00:00", "Z"),
                    "subjects": int(row["subjects"]),
                }
                for row in cursor.fetchall()
            ]
        return {"collectors": collectors, "collectorCount": len(collectors)}

    def database_health(self) -> dict[str, object]:
        with self._cursor() as cursor:
            cursor.execute("SELECT NOW() AS now")
            now = cursor.fetchone()["now"].isoformat().replace("+00:00", "Z")
        return {"database": "postgresql", "checkedAt": now, "runnerHost": socket.gethostname()}


class JsonStore(Store):
    def __init__(self, data_dir: Path):
        self._data_dir = data_dir
        self._path = data_dir / "services.json"
        self._lock_path = data_dir / "services.json.lock"
        data_dir.mkdir(parents=True, exist_ok=True)
        if not self._path.exists():
            self._write({"services": {}, "commands": [], "runs": []})

    @contextmanager
    def _locked(self) -> Iterator[dict[str, object]]:
        deadline = time.monotonic() + 5
        descriptor: int | None = None
        while descriptor is None:
            try:
                descriptor = os.open(self._lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            except FileExistsError:
                if time.monotonic() >= deadline:
                    raise TimeoutError("Timed out waiting for the service store lock")
                time.sleep(0.025)
        try:
            data = self._read()
            yield data
            self._write(data)
        finally:
            os.close(descriptor)
            self._lock_path.unlink(missing_ok=True)

    def _read(self) -> dict[str, object]:
        return json.loads(self._path.read_text(encoding="utf-8"))

    def _write(self, data: dict[str, object]) -> None:
        descriptor, name = tempfile.mkstemp(dir=self._data_dir, prefix="services-", suffix=".tmp")
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump(data, handle, indent=2)
                handle.write("\n")
            os.replace(name, self._path)
            os.chmod(self._path, 0o600)
        finally:
            if os.path.exists(name):
                os.unlink(name)

    def sync(self, specs: tuple[ServiceSpec, ...]) -> None:
        with self._locked() as data:
            services = data["services"]
            assert isinstance(services, dict)
            now = iso_now()
            registered_ids = {spec.id for spec in specs}
            for service_id in list(services):
                if service_id not in registered_ids:
                    del services[service_id]
            data["commands"] = [
                command for command in data["commands"]
                if command["serviceId"] in registered_ids
            ]
            data["runs"] = [
                run for run in data["runs"] if run["serviceId"] in registered_ids
            ]
            for spec in specs:
                current = services.get(spec.id, {})
                services[spec.id] = {
                    "id": spec.id,
                    "name": spec.name,
                    "description": spec.description,
                    "script": spec.script,
                    "enabled": current.get("enabled", True),
                    "executionMode": current.get("executionMode", spec.execution_mode),
                    "intervalSeconds": current.get("intervalSeconds", spec.interval_seconds),
                    "timeoutSeconds": spec.timeout_seconds,
                    "status": current.get("status", "idle"),
                    "lastHeartbeatAt": current.get("lastHeartbeatAt"),
                    "lastStartedAt": current.get("lastStartedAt"),
                    "lastFinishedAt": current.get("lastFinishedAt"),
                    "nextRunAt": current.get("nextRunAt"),
                    "lastError": current.get("lastError"),
                    "lastResult": current.get("lastResult"),
                    "updatedAt": current.get("updatedAt", now),
                    "updatedBy": current.get("updatedBy"),
                }

    def services(self) -> list[dict[str, object]]:
        services = self._read().get("services", {})
        return list(services.values()) if isinstance(services, dict) else []

    def heartbeat(self, service_id: str) -> None:
        with self._locked() as data:
            service = data["services"].get(service_id)
            if service:
                service["lastHeartbeatAt"] = iso_now()
                if service["enabled"] and service["status"] == "disabled":
                    service["status"] = "idle"
                elif not service["enabled"]:
                    service["status"] = "disabled"

    def claim_commands(self) -> list[dict[str, str]]:
        claimed: list[dict[str, str]] = []
        with self._locked() as data:
            services = data["services"]
            for command in data["commands"]:
                service = services.get(command["serviceId"])
                if command["status"] == "pending" and service and service["enabled"]:
                    command["status"] = "claimed"
                    command["claimedAt"] = iso_now()
                    claimed.append({"id": command["id"], "serviceId": command["serviceId"]})
        return claimed

    def start_run(self, service_id: str, trigger: str) -> str:
        run_id = str(uuid.uuid4())
        with self._locked() as data:
            now = iso_now()
            data["runs"].append(
                {
                    "id": run_id,
                    "serviceId": service_id,
                    "trigger": trigger,
                    "status": "running",
                    "startedAt": now,
                    "finishedAt": None,
                    "durationMs": None,
                    "result": None,
                    "error": None,
                }
            )
            service = data["services"][service_id]
            service["status"] = "running"
            service["lastStartedAt"] = now
            service["lastError"] = None
        return run_id

    def finish_run(
        self,
        service_id: str,
        run_id: str,
        command_id: str | None,
        interval_seconds: int,
        result: dict[str, object] | None,
        error: str | None,
        started_at: float,
    ) -> None:
        status = "failed" if error else "succeeded"
        now = datetime.now(timezone.utc)
        with self._locked() as data:
            run_started_at = now
            for run in data["runs"]:
                if run["id"] == run_id:
                    run_started_at = datetime.fromisoformat(
                        str(run["startedAt"]).replace("Z", "+00:00")
                    )
                    run.update(
                        status=status,
                        finishedAt=now.isoformat().replace("+00:00", "Z"),
                        durationMs=round((time.monotonic() - started_at) * 1000),
                        result=result,
                        error=error,
                    )
                    break
            service = data["services"][service_id]
            service.update(
                status=status,
                lastFinishedAt=now.isoformat().replace("+00:00", "Z"),
                nextRunAt=(
                    max(
                        run_started_at + timedelta(seconds=interval_seconds),
                        now,
                    ).isoformat().replace("+00:00", "Z")
                    if service.get("executionMode", "scheduled") == "scheduled"
                    else None
                ),
                lastResult=result,
                lastError=error,
            )
            if command_id:
                for command in data["commands"]:
                    if command["id"] == command_id:
                        command["status"] = "completed"
                        command["completedAt"] = iso_now()
                        break
            service_runs = [run for run in data["runs"] if run["serviceId"] == service_id]
            keep = {run["id"] for run in service_runs[-100:]}
            data["runs"] = [
                run for run in data["runs"] if run["serviceId"] != service_id or run["id"] in keep
            ]

    def _json_count(self, file_name: str, key: str) -> int:
        try:
            value = json.loads((self._data_dir / file_name).read_text(encoding="utf-8")).get(key, [])
            return len(value) if isinstance(value, list) else 0
        except (FileNotFoundError, json.JSONDecodeError):
            return 0

    def inventory_counts(self) -> dict[str, int]:
        return {
            "branches": self._json_count("branches.json", "branches"),
            "tunnels": self._json_count("tunnel-watchdog.json", "tunnels"),
            "ucmAppliances": self._json_count("ucm.json", "appliances"),
            "snmpDevices": self._json_count("snmp.json", "devices"),
        }

    def collector_freshness(self) -> dict[str, object]:
        collectors: list[dict[str, object]] = []
        for path in sorted(self._data_dir.glob("*-samples.json")):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                snapshots = data.get("subjects", {})
                latest = max(
                    (entry.get("at", "") for entry in snapshots.values()),
                    default="",
                )
                collectors.append(
                    {
                        "namespace": path.name.removesuffix("-samples.json"),
                        "latestAt": latest or None,
                        "subjects": len(snapshots),
                    }
                )
            except (json.JSONDecodeError, AttributeError):
                continue
        return {"collectors": collectors, "collectorCount": len(collectors)}

    def database_health(self) -> dict[str, object]:
        return {"database": "json", "checkedAt": iso_now(), "runnerHost": socket.gethostname()}


def create_store(repo_root: Path) -> Store:
    database_url = os.getenv("DATABASE_URL")
    if database_url and os.getenv("SERVICE_STORAGE") != "json":
        return PostgresStore(database_url)
    data_dir = Path(os.getenv("DATA_DIR", "data"))
    if not data_dir.is_absolute():
        data_dir = repo_root / data_dir
    return JsonStore(data_dir)

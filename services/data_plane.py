from __future__ import annotations

import base64
import hashlib
import json
import os
import tempfile
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


ENCRYPTED_PREFIX = "enc:v1:"


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def env_name(feature_id: str, key: str) -> str:
    def normalize(value: str) -> str:
        output: list[str] = []
        for index, character in enumerate(value):
            if not character.isalnum():
                output.append("_")
            elif index and character.isupper() and value[index - 1].islower():
                output.extend(("_", character))
            else:
                output.append(character)
        return "".join(output).upper()

    return f"NOC_{normalize(feature_id)}_{normalize(key)}"


def encryption_key() -> bytes:
    raw = os.getenv("SETTINGS_ENCRYPTION_KEY")
    if not raw:
        return hashlib.sha256(b"noc-portal-insecure-dev-key").digest()
    if len(raw) == 64:
        try:
            decoded = bytes.fromhex(raw)
            if len(decoded) == 32:
                return decoded
        except ValueError:
            pass
    try:
        decoded = base64.b64decode(raw, validate=True)
    except ValueError as error:
        raise RuntimeError("SETTINGS_ENCRYPTION_KEY must be 32 bytes in hex or base64") from error
    if len(decoded) != 32:
        raise RuntimeError("SETTINGS_ENCRYPTION_KEY must be 32 bytes in hex or base64")
    return decoded


def decrypt_secret(value: object) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    if not value.startswith(ENCRYPTED_PREFIX):
        return value
    parts = value.removeprefix(ENCRYPTED_PREFIX).split(":")
    if len(parts) != 3:
        raise RuntimeError("Malformed encrypted value")

    def decode(part: str) -> bytes:
        return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))

    iv, tag, ciphertext = map(decode, parts)
    return AESGCM(encryption_key()).decrypt(iv, ciphertext + tag, None).decode("utf-8")


class DataPlane:
    """Small Python adapter for the state shared by collectors and the API."""

    def __init__(self, repo_root: Path):
        self.repo_root = repo_root
        data_dir = Path(os.getenv("DATA_DIR", "data"))
        self.data_dir = data_dir if data_dir.is_absolute() else repo_root / data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        database_url = os.getenv("DATABASE_URL")
        self.connection = None
        if database_url and os.getenv("SERVICE_STORAGE") != "json":
            try:
                import psycopg
                from psycopg.rows import dict_row
            except ImportError as error:
                raise RuntimeError(
                    "PostgreSQL mode needs psycopg. Run: pip install -r services/requirements.txt"
                ) from error
            self.connection = psycopg.connect(database_url, autocommit=True, row_factory=dict_row)
        self.features = self._load_features()

    def close(self) -> None:
        if self.connection is not None:
            self.connection.close()

    def _load_features(self) -> dict[str, dict[str, object]]:
        path = self.repo_root / "packages/shared/generated/features.json"
        if not path.exists():
            raise RuntimeError(
                "The Python service manifest is missing. Run `pnpm features:export` before starting services."
            )
        payload = json.loads(path.read_text(encoding="utf-8"))
        return {feature["id"]: feature for feature in payload.get("features", [])}

    def _stored_feature(self, feature_id: str) -> dict[str, object] | None:
        if self.connection is not None:
            with self.connection.cursor() as cursor:
                cursor.execute(
                    'SELECT enabled, values FROM settings_features WHERE id = %s',
                    (feature_id,),
                )
                row = cursor.fetchone()
                return dict(row) if row else None
        try:
            data = json.loads((self.data_dir / "settings.json").read_text(encoding="utf-8"))
            feature = data.get("features", {}).get(feature_id)
            return feature if isinstance(feature, dict) else None
        except (FileNotFoundError, json.JSONDecodeError, AttributeError):
            return None

    def feature_enabled(self, feature_id: str) -> bool:
        manifest = self.features.get(feature_id)
        if not manifest:
            return False
        if manifest.get("alwaysOn"):
            return True
        stored = self._stored_feature(feature_id)
        return bool(stored.get("enabled")) if stored and "enabled" in stored else bool(
            manifest.get("enabledByDefault")
        )

    def config(self, feature_id: str) -> dict[str, object]:
        manifest = self.features.get(feature_id)
        if not manifest:
            raise RuntimeError(f"Unknown feature: {feature_id}")
        stored = self._stored_feature(feature_id) or {}
        values = stored.get("values") if isinstance(stored.get("values"), dict) else {}
        output: dict[str, object] = {}
        for field in manifest.get("settings", []):
            key = str(field["key"])
            environment = str(field.get("envVar") or env_name(feature_id, key))
            raw: object = os.environ.get(environment)
            if raw is None or raw == "":
                raw = values.get(key, field.get("defaultValue"))
            if isinstance(raw, str) and raw.startswith(ENCRYPTED_PREFIX):
                try:
                    raw = decrypt_secret(raw)
                except Exception:
                    raw = None
            field_type = field.get("type")
            if raw is not None and field_type in {"number", "duration"}:
                try:
                    raw = float(raw)
                    raw = int(raw) if raw.is_integer() else raw
                except (TypeError, ValueError):
                    raw = None
            elif field_type == "boolean":
                raw = raw is True or raw == "true"
            output[key] = raw
        return output

    def records(self, kind: str) -> list[dict[str, object]]:
        definitions = {
            "ucm": ("ucm_appliances", "ucm.json", "appliances"),
            "snmp": ("snmp_devices", "snmp.json", "devices"),
            "tunnel": ("tunnels", "tunnel-watchdog.json", "tunnels"),
        }
        table, file_name, key = definitions[kind]
        if self.connection is not None:
            with self.connection.cursor() as cursor:
                cursor.execute(f'SELECT data FROM "{table}" ORDER BY name')
                return [dict(row["data"]) for row in cursor.fetchall()]
        try:
            data = json.loads((self.data_dir / file_name).read_text(encoding="utf-8"))
            records = data.get(key, [])
            return [dict(item) for item in records if isinstance(item, dict)]
        except (FileNotFoundError, json.JSONDecodeError, AttributeError):
            return []

    def snapshots(self, namespace: str) -> dict[str, dict[str, object]]:
        if self.connection is not None:
            with self.connection.cursor() as cursor:
                cursor.execute(
                    'SELECT "subjectId", at, data FROM collector_snapshots WHERE namespace = %s',
                    (namespace,),
                )
                return {
                    str(row["subjectId"]): {
                        "at": row["at"].isoformat().replace("+00:00", "Z"),
                        "snapshot": dict(row["data"]),
                    }
                    for row in cursor.fetchall()
                }
        data = self._read_json(self.data_dir / f"{namespace}-samples.json", {"subjects": {}})
        subjects = data.get("subjects", {})
        return {str(key): dict(value) for key, value in subjects.items()} if isinstance(subjects, dict) else {}

    def record(
        self,
        namespace: str,
        subject_id: str,
        at: str,
        snapshot: dict[str, object],
        sample: dict[str, object] | None,
        retention_seconds: int,
    ) -> None:
        retain_since = datetime.now(timezone.utc) - timedelta(seconds=retention_seconds)
        if self.connection is not None:
            with self.connection.transaction():
                with self.connection.cursor() as cursor:
                    cursor.execute(
                        '''INSERT INTO collector_snapshots (namespace, "subjectId", at, data)
                           VALUES (%s, %s, %s, %s::jsonb)
                           ON CONFLICT (namespace, "subjectId") DO UPDATE
                           SET at = EXCLUDED.at, data = EXCLUDED.data''',
                        (namespace, subject_id, parse_iso(at), json.dumps(snapshot)),
                    )
                    if sample is not None:
                        cursor.execute(
                            '''INSERT INTO collector_samples
                               (namespace, "subjectId", at, state, "latencyMs", metrics)
                               VALUES (%s, %s, %s, %s, %s, %s::jsonb)''',
                            (
                                namespace,
                                subject_id,
                                parse_iso(str(sample["at"])),
                                str(sample["state"]),
                                sample.get("latencyMs"),
                                json.dumps(sample.get("metrics", {})),
                            ),
                        )
                    cursor.execute(
                        'DELETE FROM collector_samples WHERE namespace = %s AND at < %s',
                        (namespace, retain_since),
                    )
            return

        path = self.data_dir / f"{namespace}-samples.json"
        with self._json_lock(path):
            data = self._read_json(path, {"version": 1, "subjects": {}})
            subjects = data.setdefault("subjects", {})
            current = subjects.get(subject_id, {})
            samples = [
                item
                for item in current.get("samples", [])
                if isinstance(item, dict) and parse_iso(str(item.get("at"))) >= retain_since
            ]
            if sample is not None:
                samples.append(sample)
            subjects[subject_id] = {"at": at, "snapshot": snapshot, "samples": samples}
            self._write_json(path, data)

    def record_tunnel_check(self, tunnel_id: str, check: dict[str, object]) -> None:
        at = parse_iso(str(check["at"]))
        bucket_at = at.replace(minute=(at.minute // 5) * 5, second=0, microsecond=0)
        retain_since = at - timedelta(days=7)
        if self.connection is not None:
            state_column = {
                "up": "upChecks",
                "degraded": "degradedChecks",
                "down": "downChecks",
            }.get(str(check["state"]), "unknownChecks")
            latency = check.get("latencyMs")
            with self.connection.cursor() as cursor:
                cursor.execute(
                    f'''INSERT INTO tunnel_history_buckets
                        ("tunnelId", "startedAt", "{state_column}", "latencyTotalMs",
                         "latencyChecks", "maxLatencyMs")
                        VALUES (%s, %s, 1, %s, %s, %s)
                        ON CONFLICT ("tunnelId", "startedAt") DO UPDATE SET
                          "{state_column}" = tunnel_history_buckets."{state_column}" + 1,
                          "latencyTotalMs" = tunnel_history_buckets."latencyTotalMs" + EXCLUDED."latencyTotalMs",
                          "latencyChecks" = tunnel_history_buckets."latencyChecks" + EXCLUDED."latencyChecks",
                          "maxLatencyMs" = GREATEST(tunnel_history_buckets."maxLatencyMs", EXCLUDED."maxLatencyMs")''',
                    (
                        tunnel_id,
                        bucket_at,
                        int(latency) if latency is not None else 0,
                        1 if latency is not None else 0,
                        int(latency) if latency is not None else None,
                    ),
                )
                cursor.execute(
                    'DELETE FROM tunnel_history_buckets WHERE "startedAt" < %s',
                    (retain_since,),
                )
            return

        path = self.data_dir / "tunnel-watchdog.json"
        with self._json_lock(path):
            data = self._read_json(path, {"version": 1, "tunnels": [], "history": {}})
            history = data.setdefault("history", {})
            buckets = [
                item
                for item in history.get(tunnel_id, [])
                if parse_iso(str(item["startedAt"])) >= retain_since
            ]
            bucket_iso = bucket_at.isoformat().replace("+00:00", "Z")
            bucket = next((item for item in buckets if item["startedAt"] == bucket_iso), None)
            if bucket is None:
                bucket = {
                    "startedAt": bucket_iso,
                    "upChecks": 0,
                    "degradedChecks": 0,
                    "downChecks": 0,
                    "unknownChecks": 0,
                    "latencyTotalMs": 0,
                    "latencyChecks": 0,
                    "maxLatencyMs": None,
                }
                buckets.append(bucket)
            state_key = {
                "up": "upChecks",
                "degraded": "degradedChecks",
                "down": "downChecks",
            }.get(str(check["state"]), "unknownChecks")
            bucket[state_key] += 1
            latency = check.get("latencyMs")
            if latency is not None:
                value = int(latency)
                bucket["latencyTotalMs"] += value
                bucket["latencyChecks"] += 1
                bucket["maxLatencyMs"] = max(bucket["maxLatencyMs"] or value, value)
            history[tunnel_id] = sorted(buckets, key=lambda item: item["startedAt"])
            self._write_json(path, data)

    @staticmethod
    def _read_json(path: Path, fallback: dict[str, object]) -> dict[str, object]:
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
            return value if isinstance(value, dict) else fallback.copy()
        except (FileNotFoundError, json.JSONDecodeError):
            return fallback.copy()

    @staticmethod
    def _write_json(path: Path, data: dict[str, object]) -> None:
        descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f"{path.stem}-", suffix=".tmp")
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump(data, handle, indent=2)
                handle.write("\n")
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

    @contextmanager
    def _json_lock(self, path: Path) -> Iterator[None]:
        lock = path.with_suffix(f"{path.suffix}.lock")
        descriptor = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        try:
            yield
        finally:
            os.close(descriptor)
            lock.unlink(missing_ok=True)

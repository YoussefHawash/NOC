from __future__ import annotations

import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from services.store import PostgresStore


class FakeCursor:
    def __init__(self, connection: FakeConnection):
        self._connection = connection

    def __enter__(self) -> FakeCursor:
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def execute(self, _query: str, _params: object = None) -> None:
        if not self._connection.release_first_transaction.is_set():
            self._connection.release_first_transaction.wait(timeout=1)

    def fetchall(self) -> list[dict[str, str]]:
        return []

    def fetchone(self) -> dict[str, datetime]:
        return {"now": datetime.now(timezone.utc)}


class FakeTransaction:
    def __init__(self, connection: FakeConnection):
        self._connection = connection

    def __enter__(self) -> FakeTransaction:
        with self._connection.state_lock:
            if self._connection.in_transaction:
                raise RuntimeError("psycopg.transaction.OutOfOrderTransactionNesting")
            self._connection.in_transaction = True
            self._connection.transaction_owner = threading.get_ident()
            self._connection.transaction_started.set()
        return self

    def __exit__(self, *_args: object) -> None:
        with self._connection.state_lock:
            self._connection.in_transaction = False
            self._connection.transaction_owner = None
        return None


class FakeConnection:
    def __init__(self):
        self.state_lock = threading.Lock()
        self.in_transaction = False
        self.transaction_owner: int | None = None
        self.transaction_started = threading.Event()
        self.release_first_transaction = threading.Event()

    def transaction(self) -> FakeTransaction:
        return FakeTransaction(self)

    def cursor(self) -> FakeCursor:
        if self.in_transaction and self.transaction_owner != threading.get_ident():
            raise RuntimeError("cursor joined another thread's active transaction")
        return FakeCursor(self)


class PostgresStoreConcurrencyTest(unittest.TestCase):
    def create_store(self, connection: FakeConnection) -> PostgresStore:
        store = object.__new__(PostgresStore)
        store._connection = connection
        store._db_lock = threading.RLock()
        return store

    def test_transactional_operations_do_not_overlap_on_shared_connection(self) -> None:
        connection = FakeConnection()
        store = self.create_store(connection)

        with ThreadPoolExecutor(max_workers=2) as executor:
            claim = executor.submit(store.claim_commands)
            self.assertTrue(connection.transaction_started.wait(timeout=1))
            finish = executor.submit(
                store.finish_run,
                "fleet-inventory",
                "run-id",
                None,
                60,
                {},
                None,
                time.monotonic(),
            )
            time.sleep(0.02)
            connection.release_first_transaction.set()

            errors = [future.exception(timeout=1) for future in (claim, finish)]

        self.assertEqual(errors, [None, None])

    def test_direct_cursor_cannot_join_another_threads_transaction(self) -> None:
        connection = FakeConnection()
        store = self.create_store(connection)

        with ThreadPoolExecutor(max_workers=2) as executor:
            claim = executor.submit(store.claim_commands)
            self.assertTrue(connection.transaction_started.wait(timeout=1))
            health = executor.submit(store.database_health)
            time.sleep(0.02)
            connection.release_first_transaction.set()

            errors = [future.exception(timeout=1) for future in (claim, health)]

        self.assertEqual(errors, [None, None])


if __name__ == "__main__":
    unittest.main()

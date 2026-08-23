from datetime import datetime, timedelta, timezone
import unittest

from services.runner import due


class RunnerScheduleTest(unittest.TestCase):
    def test_naive_postgres_timestamp_is_treated_as_utc(self) -> None:
        self.assertTrue(due({"id": "test", "nextRunAt": datetime(2000, 1, 1)}))

    def test_aware_timestamp_is_normalized_to_utc(self) -> None:
        future = datetime.now(timezone(timedelta(hours=3))) + timedelta(minutes=1)
        self.assertFalse(due({"id": "test", "nextRunAt": future}))


if __name__ == "__main__":
    unittest.main()

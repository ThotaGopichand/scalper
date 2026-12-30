"""Run with python -m unittest discover -s tests. No broker login is needed."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "overlay"))
from services import scalping_review as review


class ReviewTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        database = patch.object(review, "DATABASE", Path(folder.name) / "review.db")
        database.start()
        self.addCleanup(database.stop)

    def call(self, op, user="first", broker="demo", mode="analyzer", **fields):
        return review.store(user, broker, dict(op=op, mode=mode, **fields))

    def test_completed_rounds_are_isolated_and_idempotent(self):
        today = review.datetime.datetime.now(review.IST).date().isoformat()
        fill = dict(id="sample", symbol="DEMO", qty=1, buy=10, sell=15,
                    net=4, fees=1, gross=5, open=False, fills=[{}])
        for _ in range(2):
            self.assertEqual(self.call("write", date=today, value=[fill]), {"count": 1})
        self.assertEqual(self.call("read"), [{"date": today, "rounds": [fill]}])
        for scope in (dict(user="other"), dict(broker="other"), dict(mode="live")):
            self.assertEqual(self.call("read", **scope), [])
        with self.assertRaises(ValueError):
            self.call("write", date=today, value=[dict(fill, open=True)])
        with self.assertRaises(ValueError):
            self.call("write", date="invalid", value=[fill])

    def test_profiles(self):
        self.call("profile", key="Daily", value={"tf": "1m"})
        self.assertEqual(self.call("apply", key="Daily"), {"tf": "1m"})
        self.assertIsNone(self.call("apply", key="Daily", user="other"))
        with self.assertRaises(ValueError):
            self.call("apply", key="invalid")

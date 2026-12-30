"""Exercise the shipped tracking helper against an isolated SQLAlchemy ledger."""
import ast
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import Column, Integer, String, create_engine
from sqlalchemy.orm import Session, declarative_base

Base = declarative_base()


class Leg:
    id = Column(Integer, primary_key=True)
    user_id = Column(String)
    symbol = Column(String)
    exchange = Column(String)
    product = Column(String)
    quantity = Column(Integer)


class Position(Leg, Base):
    __tablename__ = "positions"


class Fill(Leg, Base):
    __tablename__ = "fills"
    strategy = Column(String)
    action = Column(String)


class TrackingTest(unittest.TestCase):
    def test_reconcile(self):
        path = Path(__file__).resolve().parents[1] / "overlay/blueprints/scalping.py"
        module = ast.parse(path.read_text(encoding="utf8"))
        module.body = [fn for fn in module.body if isinstance(fn, ast.FunctionDef)
                       and fn.name == "_recover_sandbox_positions"]
        ns = {"SCALPING_STRATEGY": "Scalping"}
        exec(compile(module, str(path), "exec"), ns)
        engine = create_engine("sqlite://")
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            for sym in ("long", "short", "mixed", "partial", "other", "flat", "manual"):
                leg = dict(user_id="demo", symbol=sym, exchange="NFO", product="NRML")
                qty = {"short": -65, "flat": 0}.get(sym, 65)
                db.add(Position(**leg, quantity=qty))
                if sym == "other":
                    leg["user_id"] = "another"
                if sym == "mixed":
                    db.add(Fill(**leg, quantity=5, action="BUY", strategy="Manual"))
                db.add(Fill(**leg, action="SELL" if qty < 0 else "BUY",
                            quantity={"partial": 20, "mixed": 60}.get(sym, 65),
                            strategy="Manual" if sym == "manual" else "Scalping"))
            db.commit()
        calls = []

        def track(symbol, exchange, product, mode):
            calls.append((symbol, mode))
            return True

        with patch.dict(sys.modules, {
            "database.sandbox_db": SimpleNamespace(engine=engine, SandboxPositions=Position, SandboxTrades=Fill),
            "database.scalping_db": SimpleNamespace(track_symbol=track),
        }):
            rows = []
            recover = ns["_recover_sandbox_positions"]
            recover("demo", rows)
            recover("demo", rows)
            self.assertCountEqual(calls, [("long", "analyze"), ("short", "analyze")])
            self.assertEqual(len(rows), 2)
            rows.clear()
            recover("demo", rows)
            self.assertEqual(len(rows), 2)
        engine.dispose()

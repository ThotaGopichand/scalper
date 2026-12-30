"""Per-session journal and profile storage, separate from order execution."""

import contextlib
import datetime
import json
import sqlite3
from pathlib import Path

IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
DATABASE = Path(__file__).resolve().parents[1] / "db" / "scalper_review.db"


def store(user, broker, payload):
    owner = json.dumps([user, broker])
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with contextlib.closing(sqlite3.connect(DATABASE)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS items(
            owner TEXT, mode TEXT, kind TEXT, key TEXT, data TEXT,
            PRIMARY KEY(owner,mode,kind,key))""")
        return transact(db, owner, payload)


def transact(db, owner, request):
    op = request["op"]
    mode = request["mode"]
    if mode not in ("live", "analyzer"):
        raise ValueError()
    today = datetime.datetime.now(IST).date().isoformat()

    def save(kind, key, record):
        db.execute(
            "insert or replace into items values(?,?,?,?,?)",
            (
                owner,
                mode,
                kind,
                key,
                json.dumps(record, allow_nan=False, separators=(",", ":")),
            ),
        )

    def load(kind, key):
        row = db.execute(
            "select data from items where owner=? and mode=? and kind=? and key=?",
            (owner, mode, kind, key),
        ).fetchone()
        return json.loads(row[0]) if row else None

    if op == "write":
        if request["date"] != today:
            raise ValueError()
        value = request["value"]
        if not isinstance(value, list) or not 0 < len(value) <= 500:
            raise ValueError()
        old = {t["id"]: t for t in load("trades", today) or []}
        for t in value:
            if (
                not isinstance(t, dict)
                or not isinstance(t["id"], str)
                or not isinstance(t["symbol"], str)
                or t["open"] is not False
                or not isinstance(t["fills"], list)
            ):
                raise ValueError()
            if len(t["id"]) > 144 or len(t["symbol"]) > 90 or len(t["fills"]) > 500:
                raise ValueError()
            if any(
                type(t[k]) not in (float, int)
                for k in ("qty", "buy", "sell", "gross", "fees", "net")
            ):
                raise ValueError()
            prev = old.get(t["id"])
            if prev and len(prev["fills"]) >= len(t["fills"]):
                continue
            old[t["id"]] = t
        if len(old) > 700 or len(json.dumps(old)) > 2000000:
            raise ValueError()
        save("trades", today, list(old.values()))
        return {"count": len(old)}
    if op == "read":
        rows = db.execute(
            "select key,data from items where owner=? and mode=? and kind='trades' order by key desc limit 120",
            (owner, mode),
        )
        return [{"date": d, "rounds": json.loads(v)} for d, v in rows]
    if op in ("profile", "apply"):
        key = request["key"]
        if key not in ("Daily", "Expiry", "Study"):
            raise ValueError()
        if op == "profile":
            cfg = request["value"]
            if not isinstance(cfg, dict) or len(json.dumps(cfg)) > 100000:
                raise ValueError()
            save("profile", key, cfg)
        return load("profile", key)
    raise ValueError()

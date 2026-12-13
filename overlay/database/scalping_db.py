# database/scalping_db.py
"""
Persistence for the /scalping terminal's stop-loss / trailing-SL configuration.

The trailing-SL engine itself runs in the browser (Phase 2). This module only
persists each active leg's SL config so it survives a page reload — keyed by
(symbol, exchange, product). Mirrors database/flow_db.py:
- SQLite via NullPool (one connection per op, closed immediately)
- scoped_session registered in app.py teardown_appcontext for FD hygiene
"""

import logging

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import scoped_session, sessionmaker
from sqlalchemy.sql import func

from database.engine_factory import create_db_engine

logger = logging.getLogger(__name__)

# Canonical engine factory enforces the project-wide pooling policy
# (SQLite -> NullPool with check_same_thread=False) for FD hygiene.
engine = create_db_engine()

db_session = scoped_session(sessionmaker(autocommit=False, autoflush=False, bind=engine))
Base = declarative_base()
Base.query = db_session.query_property()


class ScalpingSLState(Base):
    """One row per active leg whose stop-loss is being tracked by the terminal."""

    __tablename__ = "scalping_sl_state"
    # Mode is part of the key so the SAME leg can hold an independent SL in analyze
    # (sandbox) and live mode without one overwriting/blocking the other.
    __table_args__ = (
        UniqueConstraint("symbol", "exchange", "product", "mode", name="uq_scalping_sl_leg"),
    )

    id = Column(Integer, primary_key=True, index=True)
    symbol = Column(String(60), nullable=False)
    exchange = Column(String(10), nullable=False)  # NFO | BFO
    product = Column(String(10), nullable=False)  # MIS | NRML
    side = Column(String(4), nullable=False, default="BUY")  # BUY | SELL

    # Trading mode this SL belongs to: "analyze" (sandbox) or "live". Segregates
    # sandbox SLs from live SLs so the monitor never acts across modes.
    mode = Column(String(10), nullable=False, default="analyze")

    entry_price = Column(Float, nullable=False, default=0.0)
    quantity = Column(Integer, nullable=False, default=0)

    initial_sl = Column(Float, nullable=True)
    trailing_enabled = Column(Boolean, nullable=False, default=False)
    trailing_step = Column(Float, nullable=True)
    highest_price = Column(Float, nullable=True)  # peak LTP seen since entry (long legs)
    lowest_price = Column(Float, nullable=True)  # trough LTP seen since entry (short legs)
    current_sl = Column(Float, nullable=True)
    target = Column(Float, nullable=True)  # take-profit price (0/None = no target)

    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ScalpingTrackedSymbol(Base):
    """Instruments the scalping terminal has traded (its 'scalping list').

    Broker positions carry no OpenAlgo strategy tag, so the terminal records every
    (symbol, exchange, product) it trades here. This is how Close-All / the position
    book are scoped to the scalping strategy instead of the whole account.
    """

    __tablename__ = "scalping_tracked_symbol"
    # Mode is part of the key so analyze (sandbox) and live lists are truly
    # segregated for the same instrument leg.
    __table_args__ = (
        UniqueConstraint("symbol", "exchange", "product", "mode", name="uq_scalping_tracked"),
    )

    id = Column(Integer, primary_key=True, index=True)
    symbol = Column(String(60), nullable=False)
    exchange = Column(String(10), nullable=False)
    product = Column(String(10), nullable=False)
    # Trading mode the instrument was traded in: "analyze" (sandbox) or "live".
    mode = Column(String(10), nullable=False, default="analyze")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ScalpingIndexTrigger(Base):
    """One row per (spot symbol, target open leg) trigger on the index chart."""

    __tablename__ = "scalping_index_trigger"
    __table_args__ = (
        UniqueConstraint(
            "symbol",
            "exchange",
            "leg_symbol",
            "leg_exchange",
            "leg_product",
            "mode",
            name="uq_scalping_index_trigger_leg",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    symbol = Column(String(60), nullable=False)  # Spot/index chart symbol (e.g. NIFTY)
    exchange = Column(String(10), nullable=False)  # NSE_INDEX | BSE_INDEX | ...
    leg_symbol = Column(String(60), nullable=False)  # Target option/equity leg
    leg_exchange = Column(String(10), nullable=False)  # NFO | BFO | ...
    leg_product = Column(String(10), nullable=False)  # NRML | MIS | CNC
    leg_side = Column(String(4), nullable=False, default="BUY")  # BUY | SELL
    mode = Column(String(10), nullable=False, default="analyze")
    high_target = Column(Float, nullable=True)  # close leg when Spot LTP >= high_target
    low_stop = Column(Float, nullable=True)  # close leg when Spot LTP <= low_stop
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ScalpingIndexEntry(Base):
    """One row per pending Spot Auto-Entry trigger (fires BUY ATM CE/PE when Spot touches trigger_price)."""

    __tablename__ = "scalping_index_entry"
    __table_args__ = (
        UniqueConstraint("entry_id", "mode", name="uq_scalping_index_entry"),
    )

    id = Column(Integer, primary_key=True, index=True)
    entry_id = Column(String(64), nullable=False)
    symbol = Column(String(60), nullable=False)  # Spot/index chart symbol (e.g. NIFTY)
    exchange = Column(String(10), nullable=False)  # NSE_INDEX | BSE_INDEX
    fo_exchange = Column(String(10), nullable=False)  # NFO | BFO
    expiry = Column(String(20), nullable=False)  # DDMMMYY e.g. 17DEC26
    option_type = Column(String(2), nullable=False)  # CE | PE
    product = Column(String(10), nullable=False, default="NRML")  # NRML | MIS
    lots = Column(Integer, nullable=False, default=1)
    trigger_price = Column(Float, nullable=False)
    trigger_dir = Column(String(8), nullable=False, default="above")  # above | below
    sl_price = Column(Float, nullable=True)  # optional Option-A pending Spot SL
    tp_price = Column(Float, nullable=True)  # optional Option-A pending Spot TP
    mode = Column(String(10), nullable=False, default="analyze")
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
def init_db():
    """Create the scalping tables if they don't exist."""
    from database.db_init_helper import init_db_with_logging

    init_db_with_logging(Base, engine, "Scalping DB", logger)
    _migrate_add_columns()
    _migrate_index_trigger_table()
    _migrate_mode_unique(ScalpingSLState, "scalping_sl_state")
    _migrate_mode_unique(ScalpingTrackedSymbol, "scalping_tracked_symbol")


def _migrate_index_trigger_table():
    """Upgrade scalping_index_trigger to per-leg schema if created without leg_symbol."""
    try:
        from sqlalchemy import inspect

        inspector = inspect(engine)
        if "scalping_index_trigger" not in inspector.get_table_names():
            return
        cols = {c["name"] for c in inspector.get_columns("scalping_index_trigger")}
        if "leg_symbol" not in cols:
            ScalpingIndexTrigger.__table__.drop(bind=engine)
            ScalpingIndexTrigger.__table__.create(bind=engine)
            logger.info("Scalping DB: upgraded scalping_index_trigger to per-leg schema")
    except Exception as e:
        logger.exception(f"Error migrating scalping_index_trigger table: {e}")


def _migrate_mode_unique(model, table_name: str):
    """Recreate a table so its UNIQUE constraint includes `mode` (analyze/live).

    SQLite can't ALTER a constraint, so for DBs created before mode-scoping we
    recreate the table. Idempotent: skips when the unique constraint already covers
    `mode`. DATA-SAFE: the DROP, CREATE and re-INSERT all run inside a SINGLE
    transaction (SQLite DDL is transactional), so any mid-migration failure rolls
    back and leaves the original table + rows intact. Rows are also held in memory
    as a recovery fallback. Doing the DROP before CREATE inside the txn also avoids
    index/constraint name collisions.
    """
    from sqlalchemy import inspect, text
    from sqlalchemy.schema import CreateIndex, CreateTable

    try:
        inspector = inspect(engine)
        if table_name not in inspector.get_table_names():
            return
        uniques = inspector.get_unique_constraints(table_name)
        if any("mode" in (uc.get("column_names") or []) for uc in uniques):
            return  # already mode-scoped

        cols = [c["name"] for c in inspector.get_columns(table_name)]
        model_cols = {c.name for c in model.__table__.columns}
        common = [c for c in cols if c in model_cols]
        collist = ", ".join(common)
    except Exception as e:
        logger.exception(f"Error inspecting {table_name} for mode migration: {e}")
        return

    # Read all rows into memory FIRST — survives even a catastrophic failure below.
    try:
        with engine.connect() as conn:
            rows = [dict(r._mapping) for r in conn.execute(text(f"SELECT {collist} FROM {table_name}"))]
    except Exception as e:
        logger.exception(f"Error reading {table_name} before mode migration: {e}")
        return

    # Atomic recreate: DROP + CREATE (+ indexes) + INSERT in ONE transaction. On any
    # error the whole transaction rolls back and the original table is untouched.
    try:
        with engine.begin() as conn:
            conn.execute(text(f"DROP TABLE {table_name}"))
            conn.execute(CreateTable(model.__table__))
            for index in model.__table__.indexes:
                conn.execute(CreateIndex(index))
            if rows:
                conn.execute(model.__table__.insert(), rows)
        logger.info(
            "Scalping DB: %s recreated with mode-scoped unique constraint (%d rows preserved)",
            table_name,
            len(rows),
        )
    except Exception as e:
        logger.exception(f"Error migrating {table_name} to mode-scoped uniqueness: {e}")
        # Recovery: ensure the table exists and the in-memory rows are restored.
        try:
            model.__table__.create(engine, checkfirst=True)
            if rows:
                with engine.begin() as conn:
                    existing = conn.execute(text(f"SELECT COUNT(*) FROM {table_name}")).scalar()
                    if not existing:
                        conn.execute(model.__table__.insert(), rows)
                        logger.warning("Scalping DB: %s restored %d rows after failed migration",
                                       table_name, len(rows))
        except Exception as re:
            logger.exception(f"Recovery for {table_name} failed: {re}")


def _migrate_add_columns():
    """Add columns introduced after the table's first release (idempotent)."""
    try:
        from sqlalchemy import inspect, text

        inspector = inspect(engine)
        if "scalping_sl_state" not in inspector.get_table_names():
            return
        existing = {c["name"] for c in inspector.get_columns("scalping_sl_state")}
        with engine.begin() as conn:
            if "lowest_price" not in existing:
                conn.execute(text("ALTER TABLE scalping_sl_state ADD COLUMN lowest_price FLOAT"))
                logger.info("Scalping DB: added lowest_price column")
            if "target" not in existing:
                conn.execute(text("ALTER TABLE scalping_sl_state ADD COLUMN target FLOAT"))
                logger.info("Scalping DB: added target column")
            if "mode" not in existing:
                # Existing rows default to 'analyze' (conservative: the live
                # monitor will not auto-act on pre-existing/ambiguous SLs).
                conn.execute(
                    text("ALTER TABLE scalping_sl_state ADD COLUMN mode VARCHAR(10) "
                         "NOT NULL DEFAULT 'analyze'")
                )
                logger.info("Scalping DB: added mode column to scalping_sl_state")

        if "scalping_tracked_symbol" in inspector.get_table_names():
            tracked_cols = {c["name"] for c in inspector.get_columns("scalping_tracked_symbol")}
            if "mode" not in tracked_cols:
                with engine.begin() as conn:
                    conn.execute(
                        text("ALTER TABLE scalping_tracked_symbol ADD COLUMN mode VARCHAR(10) "
                             "NOT NULL DEFAULT 'analyze'")
                    )
                logger.info("Scalping DB: added mode column to scalping_tracked_symbol")
    except Exception as e:
        logger.exception(f"Error migrating scalping columns: {e}")


def _to_dict(row: "ScalpingSLState") -> dict:
    return {
        "symbol": row.symbol,
        "exchange": row.exchange,
        "product": row.product,
        "mode": row.mode,
        "side": row.side,
        "entry_price": row.entry_price,
        "quantity": row.quantity,
        "initial_sl": row.initial_sl,
        "trailing_enabled": row.trailing_enabled,
        "trailing_step": row.trailing_step,
        "highest_price": row.highest_price,
        "lowest_price": row.lowest_price,
        "current_sl": row.current_sl,
        "target": row.target,
        "is_active": row.is_active,
    }


def upsert_sl_state(data: dict) -> dict | None:
    """Create or update the SL state for a (symbol, exchange, product, mode) leg."""
    try:
        symbol = data["symbol"]
        exchange = data["exchange"]
        product = data["product"]
    except KeyError as e:
        logger.error(f"upsert_sl_state missing key: {e}")
        return None
    mode = data.get("mode") or "analyze"

    try:
        row = (
            db_session.query(ScalpingSLState)
            .filter_by(symbol=symbol, exchange=exchange, product=product, mode=mode)
            .first()
        )
        if row is None:
            row = ScalpingSLState(symbol=symbol, exchange=exchange, product=product, mode=mode)
            db_session.add(row)

        for field in (
            "mode",
            "side",
            "entry_price",
            "quantity",
            "initial_sl",
            "trailing_enabled",
            "trailing_step",
            "highest_price",
            "lowest_price",
            "current_sl",
            "target",
            "is_active",
        ):
            if field in data and data[field] is not None:
                setattr(row, field, data[field])

        db_session.commit()
        return _to_dict(row)
    except Exception as e:
        logger.exception(f"Error upserting scalping SL state: {e}")
        db_session.rollback()
        return None


def get_active_sl_states(mode: str | None = None) -> list[dict]:
    """Return active SL states, optionally scoped to a trading mode.

    Pass mode="analyze" or "live" to segregate sandbox SLs from live SLs.
    """
    try:
        q = db_session.query(ScalpingSLState).filter_by(is_active=True)
        if mode is not None:
            q = q.filter_by(mode=mode)
        return [_to_dict(r) for r in q.all()]
    except Exception as e:
        logger.exception(f"Error fetching scalping SL states: {e}")
        db_session.rollback()
        return []


def delete_sl_state(symbol: str, exchange: str, product: str, mode: str | None = None) -> bool:
    """Remove the SL state for a leg. Scoped to `mode` when given (so clearing a
    sandbox SL never removes the live SL for the same leg, and vice-versa)."""
    try:
        q = db_session.query(ScalpingSLState).filter_by(
            symbol=symbol, exchange=exchange, product=product
        )
        if mode is not None:
            q = q.filter_by(mode=mode)
        deleted = q.delete()
        db_session.commit()
        return deleted > 0
    except Exception as e:
        logger.exception(f"Error deleting scalping SL state: {e}")
        db_session.rollback()
        return False


def track_symbol(symbol: str, exchange: str, product: str, mode: str = "analyze") -> bool:
    """Record a (symbol, exchange, product, mode) as part of the scalping list.

    The trading mode is part of the key so analyze (sandbox) and live lists are
    truly segregated — the same leg can appear independently in both. Idempotent.
    """
    try:
        exists = (
            db_session.query(ScalpingTrackedSymbol)
            .filter_by(symbol=symbol, exchange=exchange, product=product, mode=mode)
            .first()
        )
        if exists is None:
            db_session.add(
                ScalpingTrackedSymbol(
                    symbol=symbol, exchange=exchange, product=product, mode=mode
                )
            )
            db_session.commit()
        return True
    except Exception as e:
        logger.exception(f"Error tracking scalping symbol: {e}")
        db_session.rollback()
        return False


def get_tracked_symbols(mode: str | None = None) -> list[dict]:
    """Return the scalping list, optionally scoped to a trading mode."""
    try:
        q = db_session.query(ScalpingTrackedSymbol)
        if mode is not None:
            q = q.filter_by(mode=mode)
        return [
            {"symbol": r.symbol, "exchange": r.exchange, "product": r.product, "mode": r.mode}
            for r in q.all()
        ]
    except Exception as e:
        logger.exception(f"Error fetching scalping tracked symbols: {e}")
        db_session.rollback()
        return []


def clear_tracked_symbols(mode: str | None = None) -> bool:
    """Clear the scalping list, optionally only for one trading mode."""
    try:
        q = db_session.query(ScalpingTrackedSymbol)
        if mode is not None:
            q = q.filter_by(mode=mode)
        q.delete()
        db_session.commit()
        return True
    except Exception as e:
        logger.exception(f"Error clearing scalping tracked symbols: {e}")
        db_session.rollback()
        return False


def _index_trigger_to_dict(row: "ScalpingIndexTrigger") -> dict:
    return {
        "symbol": row.symbol,
        "exchange": row.exchange,
        "leg_symbol": row.leg_symbol,
        "leg_exchange": row.leg_exchange,
        "leg_product": row.leg_product,
        "leg_side": row.leg_side,
        "mode": row.mode,
        "high_target": row.high_target,
        "low_stop": row.low_stop,
        "is_active": row.is_active,
    }


def upsert_index_trigger(data: dict) -> dict | None:
    """Create or update the spot trigger for a (symbol, exchange, leg, mode)."""
    try:
        symbol = data["symbol"]
        exchange = data["exchange"]
        leg_symbol = data["leg_symbol"]
        leg_exchange = data["leg_exchange"]
        leg_product = data["leg_product"]
    except KeyError as e:
        logger.error(f"upsert_index_trigger missing key: {e}")
        return None
    mode = data.get("mode") or "analyze"
    leg_side = data.get("leg_side") or "BUY"
    high = data.get("high_target")
    low = data.get("low_stop")
    high_val = float(high) if high is not None and float(high) > 0 else None
    low_val = float(low) if low is not None and float(low) > 0 else None

    if high_val is None and low_val is None:
        delete_index_trigger(symbol, exchange, leg_symbol, leg_exchange, leg_product, mode=mode)
        return {
            "symbol": symbol,
            "exchange": exchange,
            "leg_symbol": leg_symbol,
            "leg_exchange": leg_exchange,
            "leg_product": leg_product,
            "leg_side": leg_side,
            "mode": mode,
            "high_target": None,
            "low_stop": None,
            "is_active": False,
        }

    try:
        row = (
            db_session.query(ScalpingIndexTrigger)
            .filter_by(
                symbol=symbol,
                exchange=exchange,
                leg_symbol=leg_symbol,
                leg_exchange=leg_exchange,
                leg_product=leg_product,
                mode=mode,
            )
            .first()
        )
        if row is None:
            row = ScalpingIndexTrigger(
                symbol=symbol,
                exchange=exchange,
                leg_symbol=leg_symbol,
                leg_exchange=leg_exchange,
                leg_product=leg_product,
                mode=mode,
            )
            db_session.add(row)
        row.leg_side = leg_side
        row.high_target = high_val
        row.low_stop = low_val
        row.is_active = bool(data.get("is_active", True))
        db_session.commit()
        return _index_trigger_to_dict(row)
    except Exception as e:
        logger.exception(f"Error upserting scalping index trigger: {e}")
        db_session.rollback()
        return None


def get_active_index_triggers(mode: str | None = None) -> list[dict]:
    """Return active index/spot triggers, optionally scoped to a trading mode."""
    try:
        q = db_session.query(ScalpingIndexTrigger).filter_by(is_active=True)
        if mode is not None:
            q = q.filter_by(mode=mode)
        return [_index_trigger_to_dict(r) for r in q.all()]
    except Exception as e:
        logger.exception(f"Error fetching scalping index triggers: {e}")
        db_session.rollback()
        return []


def delete_index_trigger(
    symbol: str,
    exchange: str,
    leg_symbol: str,
    leg_exchange: str,
    leg_product: str,
    mode: str | None = None,
) -> bool:
    """Remove the spot trigger for a specific leg on (symbol, exchange)."""
    try:
        q = db_session.query(ScalpingIndexTrigger).filter_by(
            symbol=symbol,
            exchange=exchange,
            leg_symbol=leg_symbol,
            leg_exchange=leg_exchange,
            leg_product=leg_product,
        )
        if mode is not None:
            q = q.filter_by(mode=mode)
        deleted = q.delete()
        db_session.commit()
        return deleted > 0
    except Exception as e:
        logger.exception(f"Error deleting scalping index trigger: {e}")
        db_session.rollback()
        return False


def delete_index_triggers_for_leg(
    leg_symbol: str, leg_exchange: str, leg_product: str, mode: str | None = None
) -> list[dict]:
    """Delete all index triggers bound to a closed position leg and return descriptors."""
    try:
        q = db_session.query(ScalpingIndexTrigger).filter_by(
            leg_symbol=leg_symbol, leg_exchange=leg_exchange, leg_product=leg_product
        )
        if mode is not None:
            q = q.filter_by(mode=mode)
        rows = [_index_trigger_to_dict(r) for r in q.all()]
        if rows:
            q.delete()
            db_session.commit()
        return rows
    except Exception as e:
        logger.exception(f"Error deleting spot triggers for leg: {e}")
        db_session.rollback()
        return []


def clear_index_triggers(mode: str | None = None) -> list[dict]:
    """Delete all active spot triggers for `mode` and return the cleared descriptors."""
    try:
        q = db_session.query(ScalpingIndexTrigger)
        if mode is not None:
            q = q.filter_by(mode=mode)
        rows = [_index_trigger_to_dict(r) for r in q.all()]
        if rows:
            q.delete()
            db_session.commit()
        return rows
    except Exception as e:
        logger.exception(f"Error clearing scalping index triggers: {e}")
        db_session.rollback()
        return []


def _index_entry_to_dict(row: "ScalpingIndexEntry") -> dict:
    return {
        "entry_id": row.entry_id,
        "symbol": row.symbol,
        "exchange": row.exchange,
        "fo_exchange": row.fo_exchange,
        "expiry": row.expiry,
        "option_type": row.option_type,
        "product": row.product,
        "lots": row.lots,
        "trigger_price": row.trigger_price,
        "trigger_dir": row.trigger_dir,
        "sl_price": row.sl_price,
        "tp_price": row.tp_price,
        "mode": row.mode,
        "is_active": row.is_active,
    }


def upsert_index_entry(data: dict) -> dict | None:
    """Create or update a pending Spot Auto-Entry trigger."""
    try:
        entry_id = data["entry_id"]
        symbol = data["symbol"]
        exchange = data["exchange"]
        fo_exchange = data["fo_exchange"]
        expiry = data["expiry"]
        option_type = data["option_type"]
        trigger_price = float(data["trigger_price"])
    except (KeyError, TypeError, ValueError) as e:
        logger.error(f"upsert_index_entry invalid payload: {e}")
        return None
    mode = data.get("mode") or "analyze"
    sl = data.get("sl_price")
    tp = data.get("tp_price")
    sl_val = float(sl) if sl is not None and float(sl) > 0 else None
    tp_val = float(tp) if tp is not None and float(tp) > 0 else None

    try:
        row = (
            db_session.query(ScalpingIndexEntry)
            .filter_by(entry_id=entry_id, mode=mode)
            .first()
        )
        if row is None:
            row = ScalpingIndexEntry(entry_id=entry_id, mode=mode)
            db_session.add(row)
        row.symbol = symbol
        row.exchange = exchange
        row.fo_exchange = fo_exchange
        row.expiry = expiry
        row.option_type = option_type
        row.product = data.get("product") or "NRML"
        row.lots = int(data.get("lots") or 1)
        row.trigger_price = trigger_price
        row.trigger_dir = data.get("trigger_dir") or "above"
        row.sl_price = sl_val
        row.tp_price = tp_val
        row.is_active = bool(data.get("is_active", True))
        db_session.commit()
        return _index_entry_to_dict(row)
    except Exception as e:
        logger.exception(f"Error upserting scalping index entry: {e}")
        db_session.rollback()
        return None


def get_active_index_entries(mode: str | None = None) -> list[dict]:
    """Return active Spot Auto-Entry triggers, optionally scoped to mode."""
    try:
        q = db_session.query(ScalpingIndexEntry).filter_by(is_active=True)
        if mode is not None:
            q = q.filter_by(mode=mode)
        return [_index_entry_to_dict(r) for r in q.all()]
    except Exception as e:
        logger.exception(f"Error fetching scalping index entries: {e}")
        db_session.rollback()
        return []


def delete_index_entry(entry_id: str, mode: str | None = None) -> bool:
    """Remove a pending Spot Auto-Entry trigger."""
    try:
        q = db_session.query(ScalpingIndexEntry).filter_by(entry_id=entry_id)
        if mode is not None:
            q = q.filter_by(mode=mode)
        deleted = q.delete()
        db_session.commit()
        return deleted > 0
    except Exception as e:
        logger.exception(f"Error deleting scalping index entry: {e}")
        db_session.rollback()
        return False

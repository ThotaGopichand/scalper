# database/scalping_db.py
"""
Persistence for the /scalping terminal's stop-loss / trailing-SL configuration.

The trailing-SL engine itself runs in the browser (Phase 2). This module only
persists each active leg's SL config so it survives a page reload — keyed by
(symbol, exchange, product). Mirrors database/flow_db.py:
- SQLite via NullPool (one connection per op, closed immediately)
- scoped_session registered in app.py teardown_appcontext for FD hygiene
"""

import json
import logging
from datetime import datetime, timezone, timedelta

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.exc import IntegrityError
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
    entry_spot_price = Column(Float, nullable=True)  # spot price when entered via Pre-Entry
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


class ScalpingDailyRiskState(Base):
    """Per-(IST trade date, mode) tamper-resistant daily risk controls & lock state."""

    __tablename__ = "scalping_daily_risk_state"
    __table_args__ = (
        UniqueConstraint("trade_date", "mode", name="uq_scalping_daily_risk"),
    )

    id = Column(Integer, primary_key=True, index=True)
    trade_date = Column(String(10), nullable=False)  # YYYY-MM-DD (IST)
    mode = Column(String(10), nullable=False, default="analyze")
    opening_capital = Column(Float, nullable=False, default=0.0)
    max_trade_loss_pct = Column(Float, nullable=False, default=2.0)
    reset_win_pct = Column(Float, nullable=False, default=2.0)
    streak_limit = Column(Integer, nullable=False, default=3)
    max_daily_loss_pct = Column(Float, nullable=False, default=20.0)
    first_trade_placed = Column(Boolean, nullable=False, default=False)
    consecutive_losses = Column(Integer, nullable=False, default=0)
    realized_pnl = Column(Float, nullable=False, default=0.0)
    unrealized_pnl = Column(Float, nullable=False, default=0.0)
    is_locked = Column(Boolean, nullable=False, default=False)
    lock_reason = Column(String(255), nullable=True)
    locked_at = Column(DateTime(timezone=True), nullable=True)
    ignored_before_sec = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class ScalpingJournalDay(Base):
    """One journal row per (IST trade date, mode) for the Daily Journal tab.

    The terminal auto-saves the day's net-P&L stats snapshot (a JSON blob built
    in the browser from the charge-validated books) plus free-form notes. The
    snapshot and notes are upserted independently, so saving notes for a past
    day never clobbers its stored snapshot and vice-versa.
    """

    __tablename__ = "scalping_journal_day"
    __table_args__ = (
        UniqueConstraint("trade_date", "mode", name="uq_scalping_journal_day"),
    )

    id = Column(Integer, primary_key=True, index=True)
    trade_date = Column(String(10), nullable=False)  # YYYY-MM-DD (IST)
    mode = Column(String(10), nullable=False, default="analyze")
    notes = Column(Text, nullable=True)
    snapshot_json = Column(Text, nullable=True)  # day's net-P&L stats snapshot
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

        if "scalping_index_trigger" in inspector.get_table_names():
            trig_cols = {c["name"] for c in inspector.get_columns("scalping_index_trigger")}
            if "entry_spot_price" not in trig_cols:
                with engine.begin() as conn:
                    conn.execute(
                        text("ALTER TABLE scalping_index_trigger ADD COLUMN entry_spot_price FLOAT")
                    )
                logger.info("Scalping DB: added entry_spot_price column to scalping_index_trigger")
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


def upsert_sl_state(data: dict, update_only: bool = False) -> dict | None:
    """Create or update the SL state for a (symbol, exchange, product, mode) leg."""
    try:
        symbol = data["symbol"]
        exchange = data["exchange"]
        product = data["product"]
    except KeyError as e:
        logger.error(f"upsert_sl_state missing key: {e}")
        return None
    mode = data.get("mode") or "analyze"

    def _apply(row: "ScalpingSLState") -> None:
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

    try:
        row = (
            db_session.query(ScalpingSLState)
            .filter_by(symbol=symbol, exchange=exchange, product=product, mode=mode)
            .first()
        )
        if row is None:
            if update_only:
                return None
            row = ScalpingSLState(symbol=symbol, exchange=exchange, product=product, mode=mode)
            db_session.add(row)

        _apply(row)
        db_session.commit()
        return _to_dict(row)
    except IntegrityError:
        db_session.rollback()
        row = (
            db_session.query(ScalpingSLState)
            .filter_by(symbol=symbol, exchange=exchange, product=product, mode=mode)
            .first()
        )
        if row is None:
            return None
        _apply(row)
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
    except IntegrityError:
        db_session.rollback()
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
        "entry_spot_price": row.entry_spot_price,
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
        if "entry_spot_price" in data:
            esp = data.get("entry_spot_price")
            row.entry_spot_price = float(esp) if esp is not None and float(esp) > 0 else None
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


def clear_index_entries(mode: str | None = None) -> list[dict]:
    """Remove all active Spot Auto-Entry triggers and return what was cleared."""
    try:
        q = db_session.query(ScalpingIndexEntry).filter_by(is_active=True)
        if mode is not None:
            q = q.filter_by(mode=mode)
        rows = [_index_entry_to_dict(r) for r in q.all()]
        if rows:
            q.delete(synchronize_session=False)
            db_session.commit()
        return rows
    except Exception as e:
        logger.exception(f"Error clearing scalping index entries: {e}")
        db_session.rollback()
        return []


_IST_TZ = timezone(timedelta(hours=5, minutes=30))


def current_ist_date_str() -> str:
    """Current trading date string in IST (`YYYY-MM-DD`)."""
    return datetime.now(_IST_TZ).strftime("%Y-%m-%d")


def _risk_state_to_dict(row: "ScalpingDailyRiskState") -> dict:
    cap = float(row.opening_capital or 0.0)
    daily_loss_pct = float(row.max_daily_loss_pct or 20.0)
    daily_pnl = float(row.realized_pnl or 0.0) + float(row.unrealized_pnl or 0.0)
    return {
        "trade_date": row.trade_date,
        "mode": row.mode,
        "opening_capital": cap,
        "max_trade_loss_pct": float(row.max_trade_loss_pct or 2.0),
        "reset_win_pct": float(row.reset_win_pct or 2.0),
        "streak_limit": int(row.streak_limit or 3),
        "max_daily_loss_pct": daily_loss_pct,
        "first_trade_placed": bool(row.first_trade_placed),
        "consecutive_losses": int(row.consecutive_losses or 0),
        "realized_pnl": float(row.realized_pnl or 0.0),
        "unrealized_pnl": float(row.unrealized_pnl or 0.0),
        "daily_pnl": round(daily_pnl, 2),
        "daily_loss_limit": round(-(daily_loss_pct / 100.0) * cap, 2) if cap > 0 else 0.0,
        "trade_loss_threshold": (
            round(-(float(row.max_trade_loss_pct or 2.0) / 100.0) * cap, 2) if cap > 0 else 0.0
        ),
        "trade_reset_threshold": (
            round(+(float(row.reset_win_pct or 2.0) / 100.0) * cap, 2) if cap > 0 else 0.0
        ),
        "is_locked": bool(row.is_locked),
        "lock_reason": row.lock_reason,
        "locked_at": row.locked_at.isoformat() if row.locked_at else None,
        "ignored_before_sec": float(row.ignored_before_sec or 0.0),
    }


def get_or_create_daily_risk_state(mode: str = "analyze", trade_date: str | None = None) -> dict:
    """Return today's risk state row for `mode`, seeding defaults on first access."""
    tdate = trade_date or current_ist_date_str()
    try:
        row = (
            db_session.query(ScalpingDailyRiskState)
            .filter_by(trade_date=tdate, mode=mode)
            .first()
        )
        if row is None:
            # Carry forward user's latest configured thresholds from prior days.
            prev = (
                db_session.query(ScalpingDailyRiskState)
                .filter_by(mode=mode)
                .order_by(ScalpingDailyRiskState.trade_date.desc())
                .first()
            )
            row = ScalpingDailyRiskState(
                trade_date=tdate,
                mode=mode,
                opening_capital=0.0,
                max_trade_loss_pct=float(prev.max_trade_loss_pct) if prev else 2.0,
                reset_win_pct=float(prev.reset_win_pct) if prev else 2.0,
                streak_limit=int(prev.streak_limit) if prev else 3,
                max_daily_loss_pct=float(prev.max_daily_loss_pct) if prev else 20.0,
                first_trade_placed=False,
                consecutive_losses=0,
                realized_pnl=0.0,
                unrealized_pnl=0.0,
                is_locked=False,
            )
            db_session.add(row)
            db_session.commit()
        return _risk_state_to_dict(row)
    except IntegrityError:
        db_session.rollback()
        row = (
            db_session.query(ScalpingDailyRiskState)
            .filter_by(trade_date=tdate, mode=mode)
            .first()
        )
        if row is not None:
            return _risk_state_to_dict(row)
        logger.exception("Error reloading scalping daily risk state after IntegrityError")
        return {
            "trade_date": tdate,
            "mode": mode,
            "opening_capital": 0.0,
            "max_trade_loss_pct": 2.0,
            "reset_win_pct": 2.0,
            "streak_limit": 3,
            "max_daily_loss_pct": 20.0,
            "first_trade_placed": False,
            "consecutive_losses": 0,
            "realized_pnl": 0.0,
            "unrealized_pnl": 0.0,
            "daily_pnl": 0.0,
            "daily_loss_limit": 0.0,
            "trade_loss_threshold": 0.0,
            "trade_reset_threshold": 0.0,
            "is_locked": False,
            "lock_reason": None,
            "locked_at": None,
            "ignored_before_sec": 0.0,
        }
    except Exception as e:
        logger.exception(f"Error loading scalping daily risk state: {e}")
        db_session.rollback()
        return {
            "trade_date": tdate,
            "mode": mode,
            "opening_capital": 0.0,
            "max_trade_loss_pct": 2.0,
            "reset_win_pct": 2.0,
            "streak_limit": 3,
            "max_daily_loss_pct": 20.0,
            "first_trade_placed": False,
            "consecutive_losses": 0,
            "realized_pnl": 0.0,
            "unrealized_pnl": 0.0,
            "daily_pnl": 0.0,
            "daily_loss_limit": 0.0,
            "trade_loss_threshold": 0.0,
            "trade_reset_threshold": 0.0,
            "is_locked": False,
            "lock_reason": None,
            "locked_at": None,
            "ignored_before_sec": 0.0,
        }


def update_daily_risk_state(
    mode: str, fields: dict, trade_date: str | None = None
) -> dict | None:
    """Persist allowed field updates to today's risk state row."""
    tdate = trade_date or current_ist_date_str()
    try:
        get_or_create_daily_risk_state(mode=mode, trade_date=tdate)
        row = (
            db_session.query(ScalpingDailyRiskState)
            .filter_by(trade_date=tdate, mode=mode)
            .first()
        )
        if row is None:
            return None
        for key in (
            "opening_capital",
            "max_trade_loss_pct",
            "reset_win_pct",
            "streak_limit",
            "max_daily_loss_pct",
            "first_trade_placed",
            "consecutive_losses",
            "realized_pnl",
            "unrealized_pnl",
        ):
            if key in fields and fields[key] is not None:
                setattr(row, key, fields[key])
        if fields.get("is_locked") and not row.is_locked:
            row.is_locked = True
            row.lock_reason = fields.get("lock_reason") or "Daily risk limit reached"
            row.locked_at = datetime.now(_IST_TZ)
        db_session.commit()
        return _risk_state_to_dict(row)
    except Exception as e:
        logger.exception(f"Error updating scalping daily risk state: {e}")
        db_session.rollback()
        return None


def mark_first_trade_placed(mode: str, trade_date: str | None = None) -> dict | None:
    """Permanently lock rule changes for today once the first trade is placed."""
    return update_daily_risk_state(mode, {"first_trade_placed": True}, trade_date=trade_date)


def lock_daily_risk_state(mode: str, reason: str, trade_date: str | None = None) -> dict | None:
    """Idempotently lock trading for `mode` until the end of the IST trading day."""
    return update_daily_risk_state(
        mode,
        {"is_locked": True, "lock_reason": reason},
        trade_date=trade_date,
    )


def unlock_daily_risk_state_admin(mode: str, trade_date: str | None = None) -> bool:
    """SSH/CLI-only override to clear a daily lock (never exposed to HTTP routes)."""
    import time

    tdate = trade_date or current_ist_date_str()
    try:
        row = (
            db_session.query(ScalpingDailyRiskState)
            .filter_by(trade_date=tdate, mode=mode)
            .first()
        )
        if row is None:
            return False
        row.is_locked = False
        row.lock_reason = None
        row.locked_at = None
        row.consecutive_losses = 0
        row.ignored_before_sec = time.time()
        db_session.commit()
        return True
    except Exception as e:
        logger.exception(f"Error admin-unlocking scalping risk state: {e}")
        db_session.rollback()
        return False


def _journal_day_to_dict(row: "ScalpingJournalDay") -> dict:
    snapshot = None
    if row.snapshot_json:
        try:
            snapshot = json.loads(row.snapshot_json)
        except (TypeError, ValueError):
            snapshot = None
    return {
        "date": row.trade_date,
        "mode": row.mode,
        "notes": row.notes or "",
        "snapshot": snapshot,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def upsert_journal_day(
    mode: str,
    trade_date: str,
    notes: str | None = None,
    snapshot_json: str | None = None,
) -> dict | None:
    """Create or update the journal row for (trade_date, mode).

    Only the fields explicitly provided (not None) are written, so saving a
    past day's notes never clobbers its stored snapshot and vice-versa.
    """
    try:
        row = (
            db_session.query(ScalpingJournalDay)
            .filter_by(trade_date=trade_date, mode=mode)
            .first()
        )
        if row is None:
            row = ScalpingJournalDay(trade_date=trade_date, mode=mode)
            db_session.add(row)
        if notes is not None:
            row.notes = notes
        if snapshot_json is not None:
            row.snapshot_json = snapshot_json
        db_session.commit()
        return _journal_day_to_dict(row)
    except IntegrityError:
        # Raced another request creating the same day: re-fetch and re-apply.
        db_session.rollback()
        try:
            row = (
                db_session.query(ScalpingJournalDay)
                .filter_by(trade_date=trade_date, mode=mode)
                .first()
            )
            if row is None:
                return None
            if notes is not None:
                row.notes = notes
            if snapshot_json is not None:
                row.snapshot_json = snapshot_json
            db_session.commit()
            return _journal_day_to_dict(row)
        except Exception as e:
            logger.exception(f"Error upserting scalping journal day (retry): {e}")
            db_session.rollback()
            return None
    except Exception as e:
        logger.exception(f"Error upserting scalping journal day: {e}")
        db_session.rollback()
        return None


def get_journal_day(mode: str, trade_date: str) -> dict | None:
    """Return one journal day (snapshot + notes) for the mode, if saved."""
    try:
        row = (
            db_session.query(ScalpingJournalDay)
            .filter_by(trade_date=trade_date, mode=mode)
            .first()
        )
        return _journal_day_to_dict(row) if row is not None else None
    except Exception as e:
        logger.exception(f"Error fetching scalping journal day: {e}")
        db_session.rollback()
        return None


def list_journal_days(mode: str, limit: int = 60) -> list[dict]:
    """Return recent journal days (newest first), scoped to the trading mode."""
    try:
        rows = (
            db_session.query(ScalpingJournalDay)
            .filter_by(mode=mode)
            .order_by(ScalpingJournalDay.trade_date.desc())
            .limit(max(1, min(int(limit), 366)))
            .all()
        )
        return [_journal_day_to_dict(r) for r in rows]
    except Exception as e:
        logger.exception(f"Error listing scalping journal days: {e}")
        db_session.rollback()
        return []

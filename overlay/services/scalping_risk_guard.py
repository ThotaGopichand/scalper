# services/scalping_risk_guard.py
"""Server-side, tamper-resistant daily risk guard for /scalping and /m.

Rules enforced on the backend (impossible to bypass or disable from the browser):
1. Opening capital is auto-snapshotted once per IST day from broker/sandbox funds
   (and frozen for the day so drawdown thresholds never shrink mid-day).
2. Rule preferences lock automatically once the first trade of the day is placed.
3. Streak rule: consecutive closed round-trip losses >= 2% of capital lock new entries
   for the day on the 3rd loss. Only a closed trade >= +2% profit resets the streak;
   smaller wins/losses leave the streak unchanged.
4. Daily max-loss rule: if total daily P&L (realized + unrealized) drops to or below
   -20% of capital, all open scalping positions are immediately exited, pending
   Pre-Entry / SL / Spot triggers are cleared, and the terminal locks for the day.
5. Closing / reducing open positions is NEVER blocked while locked.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any

logger = logging.getLogger(__name__)

_IST = timezone(timedelta(hours=5, minutes=30))
_MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}


def _to_float(val: Any, default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def extract_opening_capital(funds_data: dict[str, Any] | None) -> float:
    """Derive start-of-day trading capital from Kotak or Sandbox funds response."""
    if not isinstance(funds_data, dict):
        return 0.0
    available = _to_float(funds_data.get("availablecash"), 0.0)
    utilized = _to_float(funds_data.get("utiliseddebits"), 0.0)
    raw_realized = funds_data.get("today_realized_pnl")
    if raw_realized in (None, ""):
        raw_realized = funds_data.get("m2mrealized")
    realized = _to_float(raw_realized, 0.0)
    unrealized = _to_float(funds_data.get("m2munrealized"), 0.0)

    opening = available + utilized - (realized + unrealized)
    if opening > 0:
        return round(opening, 2)
    gross = available + utilized
    if gross > 0:
        return round(gross, 2)
    return round(max(available, 0.0), 2)


def parse_trade_timestamp_sec(ts: str | None) -> float:
    """Parse broker/sandbox trade timestamp into epoch seconds (IST fallback)."""
    if not ts:
        return 0.0
    s = str(ts).strip()
    if not s:
        return 0.0

    # Try ISO-8601 first (handles Z, +05:30, T separator, fractional seconds)
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=_IST)
        return dt.timestamp()
    except ValueError:
        pass

    # 1. YYYY-MM-DD[T ]HH:MM:SS(.frac)?
    m = re.match(
        r"^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(?:Z|[+-]\d{2}:?\d{2})?$",
        s,
    )
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        hh = int(m.group(4) or 0)
        mm = int(m.group(5) or 0)
        ss = int(m.group(6) or 0)
        us = int((m.group(7) or "0")[:6].ljust(6, "0"))
        return datetime(y, mo, d, hh, mm, ss, us, tzinfo=_IST).timestamp()

    # 2. DD-MMM-YYYY HH:MM:SS
    m = re.match(
        r"^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\s*(AM|PM))?)?",
        s,
        re.IGNORECASE,
    )
    if m:
        dd, mon_s, yyyy = int(m.group(1)), m.group(2).lower(), int(m.group(3))
        mon = _MONTHS.get(mon_s)
        if mon:
            hh = int(m.group(4) or 0)
            mm = int(m.group(5) or 0)
            ss = int(m.group(6) or 0)
            ampm = (m.group(7) or "").upper()
            if ampm == "PM" and hh < 12:
                hh += 12
            elif ampm == "AM" and hh == 12:
                hh = 0
            return datetime(yyyy, mon, dd, hh, mm, ss, tzinfo=_IST).timestamp()

    # 3. DD/MM/YYYY HH:MM:SS or DD-MM-YYYY HH:MM:SS
    m = re.match(
        r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\s*(AM|PM))?)?",
        s,
        re.IGNORECASE,
    )
    if m:
        dd, mo, yyyy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        hh = int(m.group(4) or 0)
        mm = int(m.group(5) or 0)
        ss = int(m.group(6) or 0)
        ampm = (m.group(7) or "").upper()
        if ampm == "PM" and hh < 12:
            hh += 12
        elif ampm == "AM" and hh == 12:
            hh = 0
        return datetime(yyyy, mo, dd, hh, mm, ss, tzinfo=_IST).timestamp()

    # 4. Bare HH:MM:SS -> anchor to today IST
    m = re.match(r"^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$", s)
    if m:
        now = datetime.now(_IST)
        hh, mm, ss = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
        us = int((m.group(4) or "0")[:6].ljust(6, "0"))
        return now.replace(hour=hh, minute=mm, second=ss, microsecond=us).timestamp()

    return 0.0


def _order_tiebreak(orderid: Any) -> tuple[int, str]:
    s = str(orderid or "")
    try:
        return (int(s), s)
    except ValueError:
        return (0, s)


def evaluate_closed_trade_streak(
    trades: list[dict[str, Any]],
    capital: float,
    max_trade_loss_pct: float = 2.0,
    reset_win_pct: float = 2.0,
    streak_limit: int = 3,
    ignored_before_sec: float = 0.0,
) -> dict[str, Any]:
    """Reconstruct chronological closed round-trip trades and compute loss streak.

    Rule:
    - A closed round-trip trade with pnl <= -(max_trade_loss_pct% * capital) increments streak.
    - Only a closed round-trip trade with pnl >= +(reset_win_pct% * capital) resets streak to 0.
    - Any closed trade strictly between those thresholds leaves streak unchanged.
    - Reaching `streak_limit` triggers lock.
    """
    valid_fills = [t for t in (trades or []) if abs(_to_float(t.get("quantity"), 0.0)) > 0]
    if not valid_fills:
        return {
            "closed_sessions": [],
            "consecutive_losses": 0,
            "hit_lock": False,
            "any_trade": False,
            "realized_closed_pnl": 0.0,
        }

    # Preserve input order as secondary tiebreak after timestamp & orderid
    indexed = list(enumerate(valid_fills))
    indexed.sort(
        key=lambda pair: (
            parse_trade_timestamp_sec(pair[1].get("timestamp")),
            _order_tiebreak(pair[1].get("orderid")),
            pair[0],
        )
    )

    by_leg: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for _, t in indexed:
        ex = str(t.get("exchange") or "").strip().upper()
        sym = str(t.get("symbol") or "").strip()
        prod = str(t.get("product") or "").strip().upper()
        by_leg.setdefault((ex, sym, prod), []).append(t)

    closed_sessions: list[dict[str, Any]] = []
    seq = 0
    for (ex, sym, prod), fills in by_leg.items():
        net_qty = 0.0
        buy_val = 0.0
        sell_val = 0.0
        fills_count = 0
        for f in fills:
            qty = abs(_to_float(f.get("quantity"), 0.0))
            if qty <= 0:
                continue
            px = _to_float(f.get("average_price"), 0.0)
            act = str(f.get("action") or "").strip().upper()
            signed = -qty if act == "SELL" else qty
            # Split across 0 when a single fill flips net_qty from + to - (or - to +)
            if net_qty != 0 and ((net_qty > 0 and signed < 0 and abs(signed) > net_qty) or (net_qty < 0 and signed > 0 and signed > abs(net_qty))):
                close_qty = abs(net_qty)
                rem_qty = qty - close_qty
                if act == "SELL":
                    sell_val += close_qty * px
                else:
                    buy_val += close_qty * px
                fills_count += 1
                seq += 1
                close_ts = f.get("timestamp")
                closed_sessions.append(
                    {
                        "symbol": sym,
                        "exchange": ex,
                        "product": prod,
                        "pnl": round(sell_val - buy_val, 2),
                        "close_ts": close_ts,
                        "close_sec": parse_trade_timestamp_sec(close_ts),
                        "seq": seq,
                        "fills_count": fills_count,
                    }
                )
                buy_val = rem_qty * px if act != "SELL" else 0.0
                sell_val = rem_qty * px if act == "SELL" else 0.0
                net_qty = net_qty + signed
                fills_count = 1
                continue

            if act == "SELL":
                sell_val += qty * px
                net_qty -= qty
            else:
                buy_val += qty * px
                net_qty += qty
            fills_count += 1
            if net_qty == 0:
                seq += 1
                close_ts = f.get("timestamp")
                closed_sessions.append(
                    {
                        "symbol": sym,
                        "exchange": ex,
                        "product": prod,
                        "pnl": round(sell_val - buy_val, 2),
                        "close_ts": close_ts,
                        "close_sec": parse_trade_timestamp_sec(close_ts),
                        "seq": seq,
                        "fills_count": fills_count,
                    }
                )
                buy_val = 0.0
                sell_val = 0.0
                fills_count = 0

    closed_sessions.sort(key=lambda s: (s["close_sec"], s["seq"]))

    loss_cut = -(max_trade_loss_pct / 100.0) * capital if capital > 0 else 0.0
    win_reset = +(reset_win_pct / 100.0) * capital if capital > 0 else 0.0

    streak = 0
    hit_lock = False
    for s in closed_sessions:
        if ignored_before_sec > 0 and s["close_sec"] > 0 and s["close_sec"] <= ignored_before_sec:
            continue
        if capital <= 0:
            continue
        pnl = s["pnl"]
        if pnl <= loss_cut:
            streak += 1
            if streak >= streak_limit:
                hit_lock = True
        elif pnl >= win_reset:
            streak = 0

    return {
        "closed_sessions": closed_sessions,
        "consecutive_losses": streak,
        "hit_lock": hit_lock,
        "any_trade": True,
        "realized_closed_pnl": round(sum(s["pnl"] for s in closed_sessions), 2),
    }


def evaluate_daily_loss_limit(
    daily_pnl: float, capital: float, max_daily_loss_pct: float = 20.0
) -> bool:
    """True when combined realized + unrealized P&L breached the daily loss cap."""
    if capital <= 0:
        return False
    limit = -(max_daily_loss_pct / 100.0) * capital
    return daily_pnl <= limit


def compute_scalping_pnl_snapshot(
    positions: list[dict[str, Any]],
    trades: list[dict[str, Any]],
    tracked_keys: set[tuple[str, str, str]],
) -> dict[str, Any]:
    """Compute realized P&L, unrealized P&L, and open leg descriptors (mirrors scalpingRows.ts)."""
    aggs: dict[tuple[str, str, str], dict[str, float]] = {}

    def _ensure(sym: str, ex: str, prod: str) -> dict[str, float]:
        k = (sym, ex.upper(), prod.upper())
        if k not in aggs:
            aggs[k] = {
                "buy_qty": 0.0,
                "sell_qty": 0.0,
                "buy_val": 0.0,
                "sell_val": 0.0,
                "pos_qty": 0.0,
                "ltp": 0.0,
                "pos_avg": 0.0,
            }
        return aggs[k]

    scoped_trades: list[dict[str, Any]] = []
    for t in trades or []:
        sym = str(t.get("symbol") or "").strip()
        ex = str(t.get("exchange") or "").strip().upper()
        prod = str(t.get("product") or "").strip().upper()
        if (sym, ex, prod) not in tracked_keys:
            continue
        scoped_trades.append(t)
        rec = _ensure(sym, ex, prod)
        qty = abs(_to_float(t.get("quantity"), 0.0))
        px = _to_float(t.get("average_price"), 0.0)
        act = str(t.get("action") or "").strip().upper()
        if act == "BUY":
            rec["buy_qty"] += qty
            rec["buy_val"] += qty * px
        elif act == "SELL":
            rec["sell_qty"] += qty
            rec["sell_val"] += qty * px

    for p in positions or []:
        sym = str(p.get("symbol") or "").strip()
        ex = str(p.get("exchange") or "").strip().upper()
        prod = str(p.get("product") or "").strip().upper()
        if (sym, ex, prod) not in tracked_keys:
            continue
        rec = _ensure(sym, ex, prod)
        rec["pos_qty"] = _to_float(p.get("quantity"), 0.0)
        rec["ltp"] = _to_float(p.get("ltp"), 0.0)
        rec["pos_avg"] = _to_float(p.get("average_price"), 0.0)

    total_realized = 0.0
    total_unrealized = 0.0
    open_legs: list[dict[str, Any]] = []
    # Fixed cash term so live_daily_pnl(ltps) == fixed_cash_pnl + sum(net_qty * ltp).
    fixed_cash_pnl = 0.0

    for (sym, ex, prod), rec in aggs.items():
        if (sym, ex, prod) not in tracked_keys:
            continue
        buy_qty = rec["buy_qty"]
        sell_qty = rec["sell_qty"]
        buy_avg = rec["buy_val"] / buy_qty if buy_qty > 0 else 0.0
        sell_avg = rec["sell_val"] / sell_qty if sell_qty > 0 else 0.0
        net_qty = rec["pos_qty"]
        ltp = rec["ltp"]

        avg_price = 0.0
        unrealized = 0.0
        if net_qty > 0:
            avg_price = rec["pos_avg"] if rec["pos_avg"] > 0 else buy_avg
            if ltp > 0:
                unrealized = (ltp - avg_price) * net_qty
        elif net_qty < 0:
            avg_price = rec["pos_avg"] if rec["pos_avg"] > 0 else sell_avg
            if ltp > 0:
                unrealized = (avg_price - ltp) * abs(net_qty)

        intraday_exact = (buy_qty - sell_qty == net_qty) and (buy_qty > 0 or sell_qty > 0)
        if intraday_exact:
            if net_qty == 0:
                realized = rec["sell_val"] - rec["buy_val"]
                fixed_cash_pnl += realized
            else:
                realized = (rec["sell_val"] - rec["buy_val"] + net_qty * ltp - unrealized) if ltp > 0 else 0.0
                fixed_cash_pnl += rec["sell_val"] - rec["buy_val"]
        else:
            matched = min(buy_qty, sell_qty)
            realized = (sell_avg - buy_avg) * matched if matched > 0 else 0.0
            fixed_cash_pnl += realized - net_qty * avg_price

        total_realized += realized
        total_unrealized += unrealized
        if net_qty != 0:
            open_legs.append(
                {
                    "symbol": sym,
                    "exchange": ex,
                    "product": prod,
                    "net_qty": int(net_qty),
                    "avg_price": avg_price,
                    "ltp": ltp,
                    "intraday_exact": intraday_exact,
                }
            )

    return {
        "scoped_trades": scoped_trades,
        "realized_pnl": round(total_realized, 2),
        "unrealized_pnl": round(total_unrealized, 2),
        "daily_pnl": round(total_realized + total_unrealized, 2),
        "fixed_cash_pnl": round(fixed_cash_pnl, 2),
        "open_legs": open_legs,
    }


def is_reducing_order(
    symbol: str,
    exchange: str,
    product: str,
    action: str,
    quantity: int,
    positions: list[dict[str, Any]],
) -> bool:
    """True when the order purely shrinks or closes an existing open position."""
    ex = (exchange or "").strip().upper()
    pr = (product or "").strip().upper()
    act = (action or "").strip().upper()
    for p in positions or []:
        if (
            p.get("symbol") == symbol
            and str(p.get("exchange") or "").strip().upper() == ex
            and str(p.get("product") or "").strip().upper() == pr
        ):
            net_qty = int(_to_float(p.get("quantity"), 0.0))
            if net_qty > 0 and act == "SELL" and 0 < quantity <= net_qty:
                return True
            if net_qty < 0 and act == "BUY" and 0 < quantity <= abs(net_qty):
                return True
            return False
    return False


def emit_risk_lock_update(state: dict[str, Any]) -> None:
    """Broadcast updated daily risk guard state to connected desktop/mobile clients."""
    try:
        from extensions import socketio

        socketio.emit("scalping_risk_lock_update", state)
    except Exception as e:
        logger.debug("scalping_risk_lock_update emit failed: %s", e)


def _clear_pending_entries_on_lock(mode: str) -> None:
    from database.scalping_db import clear_index_entries

    cleared = clear_index_entries(mode=mode)
    if cleared:
        try:
            from extensions import socketio

            for ent in cleared:
                socketio.emit(
                    "scalping_index_entry_update",
                    {
                        "entry_id": ent["entry_id"],
                        "symbol": ent["symbol"],
                        "exchange": ent["exchange"],
                        "option_type": ent.get("option_type"),
                        "cleared": True,
                        "executed": False,
                        "error": "Cancelled: daily risk lock activated",
                    },
                )
        except Exception as e:
            logger.debug("clear entry emit failed: %s", e)


def sync_and_evaluate_risk(
    mode: str,
    api_key: str,
    auth_token: str | None = None,
    broker: str | None = None,
    auto_exit_on_daily_breach: bool = True,
) -> dict[str, Any]:
    """Fetch funds/tradebook/positionbook (if needed), update DB & monitor, and enforce locks."""
    from database.scalping_db import (
        get_or_create_daily_risk_state,
        get_tracked_symbols,
        lock_daily_risk_state,
        update_daily_risk_state,
    )
    from services.funds_service import get_funds
    from services.positionbook_service import get_positionbook
    from services.tradebook_service import get_tradebook

    state = get_or_create_daily_risk_state(mode=mode)

    # 1. Auto-snapshot opening capital once per IST day if not yet resolved.
    if state["opening_capital"] <= 0:
        try:
            ok_f, funds_resp, _ = get_funds(api_key=api_key, auth_token=auth_token, broker=broker)
            if ok_f and isinstance(funds_resp, dict):
                cap = extract_opening_capital(funds_resp.get("data"))
                if cap > 0:
                    updated = update_daily_risk_state(mode, {"opening_capital": cap})
                    if updated:
                        state = updated
        except Exception as e:
            logger.warning("Failed to snapshot opening capital: %s", e)

    # 2. Fetch tracked symbols + books
    tracked = get_tracked_symbols(mode=mode)
    tracked_keys = {
        (t["symbol"], t["exchange"].upper(), t["product"].upper()) for t in tracked
    }

    positions: list[dict[str, Any]] = []
    trades: list[dict[str, Any]] = []
    pos_ok = False
    trd_ok = False
    try:
        ok_p, pos_resp, _ = get_positionbook(api_key=api_key, auth_token=auth_token, broker=broker)
        if ok_p and isinstance(pos_resp, dict) and isinstance(pos_resp.get("data"), list):
            from services.scalping_execution import position_quantities

            if pos_resp.get("status") == "error":
                raise ValueError("Broker rejected position request")
            quantities = position_quantities(pos_resp["data"])
            positions = pos_resp["data"]
            pos_ok = True
    except Exception as e:
        logger.debug("Risk guard positionbook fetch failed: %s", e)

    try:
        ok_t, trd_resp, _ = get_tradebook(api_key=api_key, auth_token=auth_token, broker=broker)
        if ok_t and isinstance(trd_resp, dict) and isinstance(trd_resp.get("data"), list):
            trades = trd_resp["data"]
            trd_ok = True
    except Exception as e:
        logger.debug("Risk guard tradebook fetch failed: %s", e)

    # Clean up stale SL/Spot rules when positionbook succeeded
    if pos_ok:
        try:
            from services.scalping_risk_monitor_service import get_scalping_risk_monitor

            open_keys = {leg for leg, qty in quantities.items() if qty}
            get_scalping_risk_monitor().reconcile_open_keys(mode, open_keys)
        except Exception:
            pass

    if not pos_ok or not trd_ok:
        # Never overwrite valid risk state or active WS risk snapshot when either book failed
        return state

    pnl_snap = compute_scalping_pnl_snapshot(positions, trades, tracked_keys)
    streak_res = evaluate_closed_trade_streak(
        pnl_snap["scoped_trades"],
        capital=state["opening_capital"],
        max_trade_loss_pct=state["max_trade_loss_pct"],
        reset_win_pct=state["reset_win_pct"],
        streak_limit=state["streak_limit"],
        ignored_before_sec=state.get("ignored_before_sec", 0.0),
    )

    first_placed = bool(
        state["first_trade_placed"] or streak_res["any_trade"] or len(pnl_snap["open_legs"]) > 0
    )
    updated = update_daily_risk_state(
        mode,
        {
            "first_trade_placed": first_placed,
            "consecutive_losses": streak_res["consecutive_losses"],
            "realized_pnl": pnl_snap["realized_pnl"],
            "unrealized_pnl": pnl_snap["unrealized_pnl"],
        },
    )
    if updated:
        state = updated

    # 3. Check lock breaches
    daily_breach = evaluate_daily_loss_limit(
        pnl_snap["daily_pnl"],
        state["opening_capital"],
        max_daily_loss_pct=state["max_daily_loss_pct"],
    )
    newly_locked = False
    need_exit_all = False

    if not state["is_locked"]:
        if daily_breach:
            reason = (
                f"Daily loss limit hit ({state['max_daily_loss_pct']:g}%): "
                f"P&L {pnl_snap['daily_pnl']:+.0f} <= {state['daily_loss_limit']:.0f}"
            )
            locked = lock_daily_risk_state(mode, reason)
            if locked:
                state = locked
                newly_locked = True
                need_exit_all = bool(auto_exit_on_daily_breach and pnl_snap["open_legs"])
        elif streak_res["hit_lock"]:
            reason = (
                f"{state['streak_limit']} consecutive losses >= "
                f"{state['max_trade_loss_pct']:g}% of capital"
            )
            locked = lock_daily_risk_state(mode, reason)
            if locked:
                state = locked
                newly_locked = True
    elif daily_breach and auto_exit_on_daily_breach and pnl_snap["open_legs"]:
        need_exit_all = True

    if newly_locked:
        try:
            _clear_pending_entries_on_lock(mode)
        except Exception:
            logger.exception("Could not cancel entries on lock, continuing with exits")

    if need_exit_all:
        try:
            from blueprints.scalping import execute_scalping_close_all

            ok_ex, _, _ = execute_scalping_close_all(
                mode=mode,
                api_key=api_key,
                auth_token=auth_token,
                broker=broker,
            )
            if ok_ex:
                pnl_snap = {**pnl_snap, "open_legs": [], "unrealized_pnl": 0.0}
                updated_after = update_daily_risk_state(mode, {"unrealized_pnl": 0.0})
                if updated_after:
                    state = updated_after
        except Exception as e:
            logger.exception("Risk guard auto close-all failed: %s", e)

    # 4. Keep real-time WebSocket risk monitor fed with open legs + daily threshold
    try:
        from services.scalping_risk_monitor_service import get_scalping_risk_monitor

        get_scalping_risk_monitor().update_daily_risk_snapshot(
            mode=mode,
            opening_capital=state["opening_capital"],
            max_daily_loss_pct=state["max_daily_loss_pct"],
            fixed_cash_pnl=pnl_snap["fixed_cash_pnl"],
            open_legs=pnl_snap["open_legs"],
            is_locked=state["is_locked"],
        )
    except Exception as e:
        logger.debug("Monitor risk snapshot update skipped: %s", e)

    if newly_locked or need_exit_all:
        emit_risk_lock_update(state)

    return state

"""
Scalping Blueprint - Keyboard-driven options scalping terminal.

Serves the symbol/expiry/strike resolution API for the /scalping React page.
Reuses OpenAlgo option services and order constants. Order placement and
position management endpoints are added in later phases.

Order constants (docs/prompt/order-constants.md):
- Underlying exchange : NSE_INDEX, BSE_INDEX
- Leg exchange        : NFO (NSE index options), BFO (BSE index options)
- Product             : NRML, MIS  (CNC is equity-only and not used here)
- Price type          : MARKET (entry/exit)
- Action              : BUY, SELL
"""

import json
import math
import re
import threading
import time
from datetime import datetime, timedelta

import pytz
from flask import Blueprint, jsonify, request, session

from database.auth_db import get_api_key_for_tradingview
from database.settings_db import get_analyze_mode
from services.expiry_service import get_expiry_dates
from services.history_service import get_history
from services.option_chain_service import get_option_chain
from utils.latency_monitor import track_latency
from utils.logging import get_logger
from utils.session import check_session_validity

# Note: order/close/cancel services are imported lazily inside their routes to
# avoid a circular import at module load (mirrors blueprints/orders.py).

logger = get_logger(__name__)

scalping_bp = Blueprint("scalping_bp", __name__, url_prefix="/")

# Strategy tag stamped on every scalping order (shown in order/trade books).
SCALPING_STRATEGY = "Scalping"

# Chart history: IST timezone + per-interval lookback (trading days). The bar
# time carries a +5h30m offset (IST wall-clock seconds), which the client's live
# candle bucketing shares so the forming candle aligns with the history bars.
# ScalpChart removes it where it hands a bar to openalgo-charts, which takes real
# UTC and renders IST itself.
IST = pytz.timezone("Asia/Kolkata")
IST_OFFSET_SECONDS = 19800
CHART_INTERVAL_TRADING_DAYS = {"1m": 1, "5m": 3, "15m": 9}
_HISTORY_LIVE_TTL_SEC = 10.0
_HISTORY_STALE_TTL_SEC = 2.0
_HISTORY_PAST_TTL_SEC = 60.0
_HISTORY_REPLICA_RETRIES = 2
_HISTORY_REPLICA_BUDGET_SEC = 7.0
_HISTORY_CACHE_MAX = 128
_history_cache_guard = threading.Lock()
_history_cache: dict[tuple[str, str, str, str], tuple[float, dict]] = {}
_history_inflight_locks: dict[tuple[str, str, str, str], threading.Lock] = {}

_OI_CACHE_TTL_SEC = 15.0
_OI_CACHE_MAX = 64
_oi_cache_guard = threading.Lock()
_oi_cache: dict[tuple[str, str, str, str, int], tuple[float, dict]] = {}
_oi_inflight_locks: dict[tuple[str, str, str, str, int], threading.Lock] = {}

_EXIT_DEDUPE_SEC = 2.5
_exit_locks_guard = threading.Lock()
_exit_leg_locks: dict[tuple[str, str, str, str], threading.Lock] = {}
_recent_full_exits: dict[tuple[str, str, str, str], float] = {}
_close_all_lock = threading.Lock()

# Cache static contract metadata only. Trade ownership can change during a session.
_SYM_META_TTL_SEC = 300.0
_sym_meta_guard = threading.Lock()
_sym_meta_cache: dict[tuple[str, str], tuple[float, int, int]] = {}


def _get_exit_leg_lock(mode: str, symbol: str, exchange: str, product: str) -> threading.Lock:
    key = (mode, exchange.upper(), symbol, product.upper())
    with _exit_locks_guard:
        lock = _exit_leg_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _exit_leg_locks[key] = lock
        return lock

# Order constants enforced on the order endpoint.
VALID_ACTIONS = {"BUY", "SELL"}
# Derivatives (options/futures): lot rules apply. NFO/BFO (index+stock F&O),
# MCX (commodity), CDS (currency).
VALID_LEG_EXCHANGES = {"NFO", "BFO", "MCX", "CDS"}
VALID_EQUITY_EXCHANGES = {"NSE", "BSE"}  # equity: traded in shares, no lot rules
VALID_ORDER_EXCHANGES = VALID_LEG_EXCHANGES | VALID_EQUITY_EXCHANGES
VALID_INDEX_EXCHANGES = VALID_ORDER_EXCHANGES | {"NSE_INDEX", "BSE_INDEX"}
# Products allowed per instrument class.
DERIVATIVE_PRODUCTS = {"MIS", "NRML"}
EQUITY_PRODUCTS = {"MIS", "CNC"}
VALID_PRODUCTS = DERIVATIVE_PRODUCTS | EQUITY_PRODUCTS


def _is_derivative(exchange: str) -> bool:
    return exchange in VALID_LEG_EXCHANGES


def _allowed_products(exchange: str) -> set[str]:
    return DERIVATIVE_PRODUCTS if _is_derivative(exchange) else EQUITY_PRODUCTS


# Safety rails (server-side; the UI also enforces the lot cap).
MAX_LOTS = 20  # max lots per manual click (matches the UI selector)
MAX_ORDER_QUANTITY = 100_000  # absolute sanity ceiling to block fat-finger/abuse

# Supported index underlyings for v1, mapped to their index (quote) exchange and
# F&O (tradable) exchange. Keep this the single source of truth for the dropdown.
SUPPORTED_UNDERLYINGS = {
    "NIFTY": {"index_exchange": "NSE_INDEX", "fo_exchange": "NFO"},
    "BANKNIFTY": {"index_exchange": "NSE_INDEX", "fo_exchange": "NFO"},
    "FINNIFTY": {"index_exchange": "NSE_INDEX", "fo_exchange": "NFO"},
    "MIDCPNIFTY": {"index_exchange": "NSE_INDEX", "fo_exchange": "NFO"},
    "NIFTYNXT50": {"index_exchange": "NSE_INDEX", "fo_exchange": "NFO"},
    "SENSEX": {"index_exchange": "BSE_INDEX", "fo_exchange": "BFO"},
    "BANKEX": {"index_exchange": "BSE_INDEX", "fo_exchange": "BFO"},
}


# Index underlyings whose spot LTP comes from the index feed (NSE_INDEX/BSE_INDEX);
# everything else on NFO/BFO is a stock (NSE/BSE spot). MCX/CDS use the future.
_NSE_INDEX_UNDERLYINGS = {"NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "INDIAVIX"}
_BSE_INDEX_UNDERLYINGS = {"SENSEX", "BANKEX", "SENSEX50"}


def _underlying_quote(underlying: str, fo_exchange: str):
    """Return (symbol, exchange) to subscribe for the underlying's live LTP."""
    if fo_exchange == "NFO":
        return underlying, ("NSE_INDEX" if underlying in _NSE_INDEX_UNDERLYINGS else "NSE")
    if fo_exchange == "BFO":
        return underlying, ("BSE_INDEX" if underlying in _BSE_INDEX_UNDERLYINGS else "BSE")
    return None, None  # MCX/CDS underlying is the current-month future (set separately)


def _current_mode() -> str:
    """Trading mode for segregating scalping state: 'analyze' (sandbox) or 'live'."""
    return "analyze" if get_analyze_mode() else "live"


def _notify_risk_monitor():
    """Tell the server-side risk monitor an SL was saved/deleted (event-driven sync).

    Lazily imported to avoid a circular import at module load. Never raises into
    the request path — a monitor hiccup must not fail the SL save itself.
    """
    try:
        from services.scalping_risk_monitor_service import notify_sl_changed

        notify_sl_changed()
    except Exception as e:
        logger.debug(f"Risk monitor notify skipped: {e}")


def _get_api_key():
    """Resolve the current user's OpenAlgo API key from session."""
    username = session.get("user")
    if not username:
        return None
    return get_api_key_for_tradingview(username)


def _normalize_expiry(expiry: str) -> str:
    """Normalize an expiry string to DDMMMYY uppercase (e.g. '10-JUL-25' -> '10JUL25')."""
    return expiry.replace("-", "").replace(" ", "").upper()


@scalping_bp.route("/scalping/api/underlyings", methods=["GET"])
@check_session_validity
def underlyings():
    """Return the supported index underlyings and their exchanges for the dropdown."""
    data = [
        {
            "underlying": name,
            "index_exchange": cfg["index_exchange"],
            "fo_exchange": cfg["fo_exchange"],
        }
        for name, cfg in SUPPORTED_UNDERLYINGS.items()
    ]
    return jsonify({"status": "success", "data": data})


def _is_live_trading_session(now_ist: datetime) -> bool:
    """True on Mon-Fri at or after 09:16 IST (once intraday bars should exist)."""
    if now_ist.weekday() >= 5:
        return False
    return now_ist.hour > 9 or (now_ist.hour == 9 and now_ist.minute >= 16)


def _build_chart_candles(rows: list, keep_days: int) -> tuple[str | None, list[dict]]:
    """Filter valid positive OHLCV bars first, then bucket by IST date and deduplicate."""
    parsed_rows: list[tuple[int, float, float, float, float, float]] = []
    max_ts = 0
    for r in rows:
        ts = r.get("timestamp")
        if ts is None:
            continue
        try:
            ts_int = int(float(ts))
            o = float(r.get("open", 0))
            h = float(r.get("high", 0))
            low_p = float(r.get("low", 0))
            c = float(r.get("close", 0))
            v_raw = float(r.get("volume", 0) or 0)
        except (TypeError, ValueError):
            continue
        if ts_int > 1_000_000_000_000:
            ts_int //= 1000
        if ts_int <= 0:
            continue
        if not (
            math.isfinite(o)
            and math.isfinite(h)
            and math.isfinite(low_p)
            and math.isfinite(c)
            and o > 0
            and h > 0
            and low_p > 0
            and c > 0
        ):
            continue
        if ts_int > max_ts:
            max_ts = ts_int
        vol = v_raw if (math.isfinite(v_raw) and v_raw > 0) else 0.0
        parsed_rows.append((ts_int, o, h, low_p, c, vol))

    if not parsed_rows:
        return None, []

    # Some broker data adapters (e.g. Dhan on UTC hosts) add +19800 to intraday
    # history timestamps, placing bars +5h30m into the future relative to UTC
    # live ticks and causing the frontend to discard every live tick as stale.
    now_utc = int(time.time())
    double_ist_shift = IST_OFFSET_SECONDS if max_ts > now_utc + 3600 else 0

    by_date: dict[str, list[tuple[int, float, float, float, float, float]]] = {}
    for ts_raw, o, h, low_p, c, vol in parsed_rows:
        ts = ts_raw - double_ist_shift if ts_raw - double_ist_shift > 0 else ts_raw
        ist_dt = datetime.fromtimestamp(ts, tz=pytz.utc).astimezone(IST)
        by_date.setdefault(ist_dt.strftime("%Y-%m-%d"), []).append((ts, o, h, low_p, c, vol))

    if not by_date:
        return None, []

    selected_dates = sorted(by_date.keys())[-keep_days:]
    latest_date = selected_dates[-1]
    day_rows: list[tuple[int, float, float, float, float, float]] = []
    for dkey in selected_dates:
        day_rows.extend(by_date[dkey])
    day_rows.sort(key=lambda x: x[0])

    # Keep the latest bar per bar_time.
    dedup: dict[int, dict] = {}
    for ts, o, h, low_p, c, vol in day_rows:
        bar_time = ((ts + IST_OFFSET_SECONDS) // 60) * 60
        dedup[bar_time] = {
            "time": bar_time,
            "open": o,
            "high": h,
            "low": low_p,
            "close": c,
            "volume": vol,
        }

    candles = [dedup[t] for t in sorted(dedup.keys())]
    return latest_date, candles


def _count_moving_bars(candles: list[dict]) -> int:
    return sum(
        1 for c in candles if not (c["open"] == c["high"] == c["low"] == c["close"])
    )


def _latest_day_flat_anomaly(candles: list[dict], exchange: str, min_run: int = 8) -> bool:
    """Detect degraded broker replicas returning runs of identical flat doji bars.

    Some broker load-balanced nodes forward-fill intraday outages as long runs of
    ``O == H == L == C`` horizontal lines while peer nodes serve full OHLC bars.
    Triggers on long consecutive flat runs (>= ``min_run``) or medium flat runs
    (>= 5) when over 35% of the latest session is flat, while sparing normal
    quiet 5m/15m sessions and illiquid contracts (< 10 moving bars).
    """
    if len(candles) < 5:
        return False
    is_index = exchange.upper().endswith("_INDEX")
    last_day = (
        datetime.fromtimestamp(candles[-1]["time"] - IST_OFFSET_SECONDS, tz=pytz.utc)
        .astimezone(IST)
        .date()
    )
    moving = 0
    cur_run = 0
    max_run = 0
    day_count = 0
    for c in candles:
        c_day = (
            datetime.fromtimestamp(c["time"] - IST_OFFSET_SECONDS, tz=pytz.utc)
            .astimezone(IST)
            .date()
        )
        if c_day != last_day:
            continue
        day_count += 1
        if c["open"] == c["high"] == c["low"] == c["close"]:
            cur_run += 1
            if cur_run > max_run:
                max_run = cur_run
        else:
            moving += 1
            cur_run = 0
    if max_run >= min_run:
        return day_count >= min_run and (is_index or moving >= 10)
    return max_run >= 5 and moving < day_count * 0.65 and (is_index or moving >= 5)


@scalping_bp.route("/scalping/api/history", methods=["GET"])
@check_session_validity
def chart_history():
    """Return candles for the most recent N trading days at the given interval.

    Powers the scalping charts (candles + volume). ``interval`` is an OpenAlgo
    interval (1m/5m/15m); the lookback scales 1m->1 day, 5m->3, 15m->9. A
    generous calendar window is fetched and the latest N IST dates with data are
    kept (skips weekends/holidays without a calendar lookup). An optional
    ``date=YYYY-MM-DD`` restricts the fetch to a single day (used by the chart's
    periodic reconcile). Works for any exchange (options, futures, equity,
    indices); index symbols simply carry volume 0.
    """
    api_key = _get_api_key()
    if not api_key:
        return jsonify({"status": "error", "message": "API key not configured"}), 401

    symbol = (request.args.get("symbol", "") or "").strip().upper()[:50]
    exchange = (request.args.get("exchange", "") or "").strip().upper()[:20]
    if not symbol or not exchange:
        return jsonify({"status": "error", "message": "symbol and exchange are required"}), 400

    interval = (request.args.get("interval", "1m") or "1m").strip()
    if interval not in CHART_INTERVAL_TRADING_DAYS:
        interval = "1m"

    now_ist = datetime.now(IST)
    today_ist = now_ist.date()
    today_str = today_ist.strftime("%Y-%m-%d")
    live_session = _is_live_trading_session(now_ist)
    date_param = (request.args.get("date", "") or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", date_param):
        start_date = date_param
        end_date = date_param
        keep_days = 1
        cache_scope = date_param
        ttl = _HISTORY_PAST_TTL_SEC if date_param < today_str else _HISTORY_LIVE_TTL_SEC
    else:
        keep_days = CHART_INTERVAL_TRADING_DAYS[interval]
        start_date = (today_ist - timedelta(days=keep_days * 2 + 5)).strftime("%Y-%m-%d")
        end_date = today_str
        cache_scope = f"recent:{today_str}"
        ttl = _HISTORY_LIVE_TTL_SEC

    cache_key = (symbol, exchange, interval, cache_scope)
    now_mono = time.monotonic()
    with _history_cache_guard:
        hit = _history_cache.get(cache_key)
        if hit and now_mono < hit[0]:
            return jsonify(hit[1]), 200
        key_lock = _history_inflight_locks.setdefault(cache_key, threading.Lock())

    with key_lock:
        now_mono = time.monotonic()
        with _history_cache_guard:
            hit = _history_cache.get(cache_key)
            if hit and now_mono < hit[0]:
                return jsonify(hit[1]), 200

        try:
            success, response, status_code = get_history(
                symbol=symbol,
                exchange=exchange,
                interval=interval,
                start_date=start_date,
                end_date=end_date,
                api_key=api_key,
            )
        except Exception as e:
            logger.exception(f"scalping chart history error for {symbol}.{exchange}: {e}")
            return jsonify({"status": "error", "message": str(e)}), 500

        if not success:
            message = response.get("message") if isinstance(response, dict) else str(response)
            return jsonify(
                {"status": "error", "message": message or "History fetch failed"}
            ), status_code

        rows = response.get("data", []) if isinstance(response, dict) else []
        latest_date, candles = _build_chart_candles(rows, keep_days)

        # Some brokers (e.g. Kotak multi-day endpoint) intermittently omit today's
        # session rows from a multi-day range even when single-day today succeeds.
        # Fall back to a direct today-only fetch when recent history is stale.
        if (
            not date_param
            and live_session
            and (not candles or not latest_date or latest_date < today_str)
        ):
            try:
                extra_ok, extra_resp, _ = get_history(
                    symbol=symbol,
                    exchange=exchange,
                    interval=interval,
                    start_date=today_str,
                    end_date=today_str,
                    api_key=api_key,
                )
                if extra_ok and isinstance(extra_resp, dict):
                    extra_rows = extra_resp.get("data", []) or []
                    extra_date, extra_candles = _build_chart_candles(extra_rows, 1)
                    if extra_date == today_str and extra_candles:
                        rows = list(rows) + list(extra_rows)
                        latest_date, candles = _build_chart_candles(rows, keep_days)
            except Exception as exc:
                logger.debug(f"scalping today-fallback skipped for {symbol}.{exchange}: {exc}")

        # Heal degraded broker nodes returning all-zero rows or long flat-doji outage runs
        # when healthy peer nodes hold real OHLC bars.
        is_degraded = not candles or _latest_day_flat_anomaly(candles, exchange)
        if is_degraded:
            best_score = (latest_date or "", _count_moving_bars(candles), len(candles))
            best_date, best_candles = latest_date, candles
            retry_deadline = time.monotonic() + _HISTORY_REPLICA_BUDGET_SEC
            for attempt in range(_HISTORY_REPLICA_RETRIES):
                if time.monotonic() >= retry_deadline:
                    break
                retry_start = (
                    (today_ist - timedelta(days=5)).strftime("%Y-%m-%d")
                    if (not best_candles and start_date == end_date == today_str and attempt >= 1)
                    else start_date
                )
                try:
                    ok_r, resp_r, _ = get_history(
                        symbol=symbol,
                        exchange=exchange,
                        interval=interval,
                        start_date=retry_start,
                        end_date=end_date,
                        api_key=api_key,
                    )
                except Exception as exc:
                    logger.debug(f"scalping replica retry failed for {symbol}.{exchange}: {exc}")
                    continue
                if not ok_r or not isinstance(resp_r, dict):
                    continue
                r_rows = resp_r.get("data", []) or []
                r_date, r_candles = _build_chart_candles(r_rows, keep_days)
                if not r_candles:
                    continue
                r_score = (r_date or "", _count_moving_bars(r_candles), len(r_candles))
                if r_score > best_score:
                    best_score = r_score
                    best_date, best_candles = r_date, r_candles
                if not _latest_day_flat_anomaly(best_candles, exchange):
                    break
            latest_date, candles = best_date, best_candles
            is_degraded = not candles or _latest_day_flat_anomaly(candles, exchange)

        payload = {
            "status": "success",
            "symbol": symbol,
            "exchange": exchange,
            "interval": interval,
            "date": latest_date,
            "candles": candles,
        }
        # Avoid caching stale yesterday-only or degraded flat-bar payloads for long.
        effective_ttl = (
            _HISTORY_STALE_TTL_SEC
            if (is_degraded or (not date_param and live_session and latest_date != today_str))
            else ttl
        )
        if candles:
            with _history_cache_guard:
                if len(_history_cache) >= _HISTORY_CACHE_MAX:
                    expired = [k for k, (exp, _) in _history_cache.items() if exp <= now_mono]
                    for k in expired:
                        _history_cache.pop(k, None)
                    while len(_history_cache) >= _HISTORY_CACHE_MAX:
                        _history_cache.pop(next(iter(_history_cache)), None)
                _history_cache[cache_key] = (time.monotonic() + effective_ttl, payload)

        return jsonify(payload), 200


@scalping_bp.route("/scalping/api/all_underlyings", methods=["GET"])
@check_session_validity
def all_underlyings():
    """Return every F&O underlying available for an exchange (indices first).

    Backs the Underlying dropdown, mirroring /search/token. Options mode returns
    options-bearing underlyings; Futures mode also includes futures-only
    underlyings (e.g. MCX commodities like NATURALGASMINI). MCX/CDS always
    include futures-backed names since their options reference the future.
    """
    exchange = (request.args.get("exchange", "NFO").strip() or "NFO").upper()
    instrumenttype = (request.args.get("instrumenttype", "options").strip() or "options").lower()
    include_futures = instrumenttype == "futures" or exchange in ("MCX", "CDS")

    try:
        from database.token_db_enhanced import get_distinct_underlyings_cached

        names = get_distinct_underlyings_cached(exchange=exchange, include_futures=include_futures)
    except Exception as e:  # noqa: BLE001 - degrade gracefully if cache/db unavailable
        logger.exception(f"Error fetching underlyings for {exchange}: {e}")
        names = []

    # Drop exchange test symbols (e.g. 011NSETEST, 021BSETEST).
    names = [u for u in names if "NSETEST" not in u and "BSETEST" not in u]

    # Indices at the top, then the rest alphabetically (matches the search/token UX).
    index_names = _NSE_INDEX_UNDERLYINGS | _BSE_INDEX_UNDERLYINGS
    indices = sorted(u for u in names if u in index_names)
    rest = sorted(u for u in names if u not in index_names)
    return jsonify({"status": "success", "data": indices + rest})


@scalping_bp.route("/scalping/api/expiry", methods=["GET"])
@check_session_validity
def expiry():
    """Return expiry dates (DDMMMYY) for an underlying on an F&O exchange."""
    underlying = (request.args.get("underlying") or "").strip().upper()
    exchange = (request.args.get("exchange") or "").strip().upper()
    instrumenttype = (request.args.get("instrumenttype") or "options").strip().lower()
    if not underlying:
        return jsonify({"status": "error", "message": "underlying is required"}), 400
    if exchange not in VALID_LEG_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400

    api_key = _get_api_key()
    if not api_key:
        return jsonify(
            {"status": "error", "message": "API key not configured. Generate one at /apikey"}
        ), 401

    success, response, status_code = get_expiry_dates(
        symbol=underlying, exchange=exchange, instrumenttype=instrumenttype, api_key=api_key
    )
    if not success:
        return jsonify(response), status_code

    raw_dates = response.get("data", []) or []
    normalized = [_normalize_expiry(d) for d in raw_dates]
    return jsonify({"status": "success", "data": normalized})


def _parse_expiry(s: str):
    from datetime import datetime

    for fmt in ("%d-%b-%y", "%d-%b-%Y", "%d%b%y"):
        try:
            return datetime.strptime((s or "").upper(), fmt)
        except ValueError:
            continue
    from datetime import datetime as _dt

    return _dt.max


def _mcx_cds_option_chain(underlying, exchange, expiry_ddmmmyy, strike_count, api_key):
    """Option chain for MCX/CDS where the ATM reference is the current-month future
    (no spot symbol exists). Returns (success, response, code) matching get_option_chain.
    """
    from database.symbol import SymToken
    from database.symbol import db_session as symbol_session
    from services.quotes_service import get_quotes

    futs = (
        symbol_session.query(SymToken)
        .filter(
            SymToken.exchange == exchange,
            SymToken.name == underlying,
            SymToken.instrumenttype == "FUT",
        )
        .all()
    )
    futs = sorted(futs, key=lambda r: _parse_expiry(r.expiry))
    if not futs:
        return False, {"status": "error", "message": f"No futures for {underlying} on {exchange}"}, 400
    fut_symbol = futs[0].symbol
    ok, qresp, _qc = get_quotes(symbol=fut_symbol, exchange=exchange, api_key=api_key)
    ltp = float((qresp.get("data") or {}).get("ltp") or 0) if ok and isinstance(qresp, dict) else 0
    if ltp <= 0:
        return False, {"status": "error", "message": f"No LTP for {fut_symbol}"}, 400

    opts = (
        symbol_session.query(SymToken)
        .filter(
            SymToken.exchange == exchange,
            SymToken.name == underlying,
            SymToken.instrumenttype.in_(("CE", "PE")),
        )
        .all()
    )
    by_strike: dict = {}
    for r in opts:
        if r.strike is None or _normalize_expiry(r.expiry or "") != expiry_ddmmmyy:
            continue
        by_strike.setdefault(r.strike, {})[r.instrumenttype] = r
    all_strikes = sorted(by_strike)
    if not all_strikes:
        return False, {"status": "error", "message": "No option strikes for that expiry"}, 400

    atm = min(all_strikes, key=lambda s: abs(s - ltp))
    atm_idx = all_strikes.index(atm)
    lo = max(0, atm_idx - strike_count)
    hi = min(len(all_strikes), atm_idx + strike_count + 1)

    chain = []
    for s in all_strikes[lo:hi]:
        n = all_strikes.index(s) - atm_idx
        ce_label = "ATM" if n == 0 else (f"ITM{abs(n)}" if n < 0 else f"OTM{n}")
        pe_label = "ATM" if n == 0 else (f"OTM{abs(n)}" if n < 0 else f"ITM{n}")
        ce = by_strike[s].get("CE")
        pe = by_strike[s].get("PE")
        chain.append(
            {
                "strike": s,
                "ce": {
                    "symbol": ce.symbol if ce else None,
                    "label": ce_label,
                    "lotsize": ce.lotsize if ce else None,
                    "tick_size": ce.tick_size if ce else None,
                },
                "pe": {
                    "symbol": pe.symbol if pe else None,
                    "label": pe_label,
                    "lotsize": pe.lotsize if pe else None,
                    "tick_size": pe.tick_size if pe else None,
                },
            }
        )

    return (
        True,
        {
            "status": "success",
            "underlying": underlying,
            "underlying_ltp": ltp,
            "underlying_symbol": fut_symbol,
            "underlying_exchange": exchange,
            "expiry_date": expiry_ddmmmyy,
            "atm_strike": atm,
            "chain": chain,
            "fo_exchange": exchange,
        },
        200,
    )


@scalping_bp.route("/scalping/api/strikes", methods=["GET"])
@check_session_validity
def strikes():
    """Option chain (CE/PE around ATM) for underlying + expiry on any F&O exchange."""
    underlying = (request.args.get("underlying") or "").strip().upper()
    exchange = (request.args.get("exchange") or "").strip().upper()
    if not underlying:
        return jsonify({"status": "error", "message": "underlying is required"}), 400
    if exchange not in VALID_LEG_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400

    expiry_date = _normalize_expiry((request.args.get("expiry") or "").strip().upper())
    if not expiry_date:
        return jsonify({"status": "error", "message": "expiry parameter is required"}), 400

    try:
        strike_count = int(request.args.get("strike_count", 10))
    except (TypeError, ValueError):
        strike_count = 10
    strike_count = max(1, min(strike_count, 50))

    api_key = _get_api_key()
    if not api_key:
        return jsonify(
            {"status": "error", "message": "API key not configured. Generate one at /apikey"}
        ), 401

    # The scalping ladder only needs the strike list + ATM + symbols (it streams live
    # prices over the WebSocket feed), so default to a structure-only build that skips
    # the slow per-strike broker multiquote. Pass ?quotes=true to include live quotes.
    with_quotes = (request.args.get("quotes", "false").strip().lower() == "true")

    if exchange in ("NFO", "BFO"):
        success, response, status_code = get_option_chain(
            underlying=underlying,
            exchange=exchange,
            expiry_date=expiry_date,
            strike_count=strike_count,
            api_key=api_key,
            with_quotes=with_quotes,
        )
        if isinstance(response, dict):
            response["fo_exchange"] = exchange
            u_sym, u_exch = _underlying_quote(underlying, exchange)
            response["underlying_symbol"] = u_sym
            response["underlying_exchange"] = u_exch
        return jsonify(response), status_code

    # MCX / CDS — ATM from the current-month future.
    success, response, status_code = _mcx_cds_option_chain(
        underlying, exchange, expiry_date, strike_count, api_key
    )
    return jsonify(response), status_code


def _build_oi_profile_payload(
    chain_resp: dict, underlying: str, exchange: str, expiry_date: str
) -> dict:
    """Extract per-strike Call/Put OI bars and highest-OI Support/Resistance strikes."""
    strikes_out: list[dict] = []
    max_call_oi = 0
    max_put_oi = 0
    resistance_strike: float | None = None
    support_strike: float | None = None

    for row in chain_resp.get("chain") or []:
        try:
            strike_val = float(row.get("strike") or 0)
        except (TypeError, ValueError):
            continue
        if strike_val <= 0:
            continue
        ce = row.get("ce") or {}
        pe = row.get("pe") or {}
        try:
            call_oi = max(0, int(float(ce.get("oi") or 0)))
        except (TypeError, ValueError):
            call_oi = 0
        try:
            put_oi = max(0, int(float(pe.get("oi") or 0)))
        except (TypeError, ValueError):
            put_oi = 0
        if call_oi > max_call_oi:
            max_call_oi = call_oi
            resistance_strike = strike_val
        if put_oi > max_put_oi:
            max_put_oi = put_oi
            support_strike = strike_val
        strikes_out.append({"strike": strike_val, "call_oi": call_oi, "put_oi": put_oi})

    return {
        "status": "success",
        "underlying": underlying,
        "exchange": exchange,
        "expiry_date": expiry_date,
        "atm_strike": chain_resp.get("atm_strike"),
        "underlying_ltp": chain_resp.get("underlying_ltp"),
        "max_call_oi": max_call_oi,
        "max_put_oi": max_put_oi,
        "resistance_strike": resistance_strike,
        "support_strike": support_strike,
        "strikes": strikes_out,
        "updated_at": datetime.now(IST).strftime("%H:%M:%S"),
    }


@scalping_bp.route("/scalping/api/oi_profile", methods=["GET"])
@check_session_validity
def oi_profile():
    """Return 15s-cached Call/Put strike OI profile + OI Support & Resistance."""
    underlying = (request.args.get("underlying") or "").strip().upper()
    exchange = (request.args.get("exchange") or "").strip().upper()
    if not underlying:
        return jsonify({"status": "error", "message": "underlying is required"}), 400
    if exchange not in ("NFO", "BFO"):
        return jsonify(
            {
                "status": "success",
                "underlying": underlying,
                "exchange": exchange,
                "expiry_date": "",
                "max_call_oi": 0,
                "max_put_oi": 0,
                "resistance_strike": None,
                "support_strike": None,
                "strikes": [],
                "updated_at": datetime.now(IST).strftime("%H:%M:%S"),
            }
        ), 200

    expiry_date = _normalize_expiry((request.args.get("expiry") or "").strip().upper())
    if not expiry_date:
        return jsonify({"status": "error", "message": "expiry parameter is required"}), 400

    try:
        strike_count = int(request.args.get("strike_count", 12))
    except (TypeError, ValueError):
        strike_count = 12
    strike_count = max(4, min(strike_count, 25))

    api_key = _get_api_key()
    if not api_key:
        return jsonify(
            {"status": "error", "message": "API key not configured. Generate one at /apikey"}
        ), 401

    mode = _current_mode()
    cache_key = (mode, underlying, exchange, expiry_date, strike_count)
    now_mono = time.monotonic()
    with _oi_cache_guard:
        hit = _oi_cache.get(cache_key)
        if hit and now_mono < hit[0]:
            return jsonify(hit[1]), 200
        key_lock = _oi_inflight_locks.setdefault(cache_key, threading.Lock())

    with key_lock:
        now_mono = time.monotonic()
        with _oi_cache_guard:
            hit = _oi_cache.get(cache_key)
            if hit and now_mono < hit[0]:
                return jsonify(hit[1]), 200

        success, response, status_code = get_option_chain(
            underlying=underlying,
            exchange=exchange,
            expiry_date=expiry_date,
            strike_count=strike_count,
            api_key=api_key,
            with_quotes=True,
        )
        if not success or not isinstance(response, dict):
            msg = response.get("message") if isinstance(response, dict) else "OI fetch failed"
            return jsonify({"status": "error", "message": msg}), status_code

        payload = _build_oi_profile_payload(response, underlying, exchange, expiry_date)
        if payload["max_call_oi"] > 0 or payload["max_put_oi"] > 0:
            with _oi_cache_guard:
                if len(_oi_cache) >= _OI_CACHE_MAX:
                    expired = [k for k, (exp, _) in _oi_cache.items() if exp <= now_mono]
                    for k in expired:
                        _oi_cache.pop(k, None)
                    while len(_oi_cache) >= _OI_CACHE_MAX:
                        _oi_cache.pop(next(iter(_oi_cache)), None)
                _oi_cache[cache_key] = (time.monotonic() + _OI_CACHE_TTL_SEC, payload)
        return jsonify(payload), 200


@scalping_bp.route("/scalping/api/search", methods=["GET"])
@check_session_validity
def search():
    """Search instruments on an exchange (equity on NSE/BSE, futures on NFO/BFO)."""
    exchange = (request.args.get("exchange") or "").strip().upper()
    query = (request.args.get("query") or "").strip()
    if exchange not in VALID_ORDER_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400
    if len(query) < 2:
        return jsonify({"status": "success", "data": []})

    api_key = _get_api_key()
    if not api_key:
        return jsonify(
            {"status": "error", "message": "API key not configured. Generate one at /apikey"}
        ), 401

    from services.search_service import search_symbols

    success, response, status_code = search_symbols(query=query, exchange=exchange, api_key=api_key)
    return jsonify(response), status_code


@scalping_bp.route("/scalping/api/futures", methods=["GET"])
@check_session_validity
def futures():
    """Return the futures contracts for an underlying on a derivative exchange.

    Lets the UI offer a per-expiry futures picker (underlying + expiry -> the framed
    FUT symbol) for any exchange (NFO/BFO/MCX/CDS).
    """
    underlying = (request.args.get("underlying") or "").strip().upper()
    exchange = (request.args.get("exchange") or "").strip().upper()
    if not underlying:
        return jsonify({"status": "error", "message": "underlying is required"}), 400
    if exchange not in VALID_LEG_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400

    from datetime import datetime

    from database.symbol import SymToken
    from database.symbol import db_session as symbol_session

    rows = (
        symbol_session.query(SymToken)
        .filter(
            SymToken.exchange == exchange,
            SymToken.name == underlying,
            SymToken.instrumenttype == "FUT",
        )
        .all()
    )

    def parse_expiry(s: str):
        for fmt in ("%d-%b-%y", "%d-%b-%Y", "%d%b%y"):
            try:
                return datetime.strptime((s or "").upper(), fmt)
            except ValueError:
                continue
        return datetime.max

    contracts = sorted(
        (_serialize_futures_contract(r) for r in rows),
        key=lambda c: parse_expiry(c["expiry"]),
    )
    return jsonify({"status": "success", "data": contracts})


def _serialize_futures_contract(row):
    """Preserve canonical metadata already stored on the master-contract row."""
    return {
        "symbol": row.symbol,
        "expiry": row.expiry,
        "lotsize": row.lotsize,
        "tick_size": row.tick_size,
    }


def _resolve_session_auth():
    """Return (auth_token, broker, api_key, error_response, status_code).

    Resolves the api_key ONLY (auth_token/broker always None) and lets the service
    layer route by mode: api_key alone → sandbox in analyze mode, live broker
    otherwise — the same path the REST API and React dashboard use. We deliberately
    do NOT pass auth_token + broker because:
      - place_order requires `apikey` for validation regardless of auth path, so
        omitting it (live mode) caused "Missing mandatory field(s): apikey";
      - get_positionbook routes by param presence, so passing auth_token + broker
        in analyze mode would read the LIVE book and miss sandbox positions.
    """
    username = session.get("user")
    if not username:
        return None, None, None, {"status": "error", "message": "Not authenticated"}, 401

    api_key = get_api_key_for_tradingview(username)
    if not api_key:
        return (
            None, None, None,
            {"status": "error", "message": "API key required. Generate one at /apikey"},
            401,
        )
    return None, None, api_key, None, None


def _get_symbol_meta_cached(symbol: str, exchange: str) -> tuple[int, int]:
    """Return (lotsize, freeze_qty) using a 5-minute in-memory cache."""
    key = (symbol, exchange)
    now_mono = time.monotonic()
    with _sym_meta_guard:
        cached = _sym_meta_cache.get(key)
        if cached and now_mono < cached[0]:
            return cached[1], cached[2]

    from database.symbol import SymToken
    from database.symbol import db_session as symbol_session

    rec = (
        symbol_session.query(SymToken)
        .filter(SymToken.symbol == symbol, SymToken.exchange == exchange)
        .first()
    )
    if not rec or not rec.lotsize or rec.lotsize <= 0:
        return 0, 0

    lotsize = int(rec.lotsize)
    freeze = 0
    try:
        from database.qty_freeze_db import get_freeze_qty_for_option

        raw_freeze = get_freeze_qty_for_option(symbol, exchange)
        if raw_freeze and raw_freeze > 0:
            freeze = int(raw_freeze)
    except Exception as e:
        logger.warning(f"Scalping freeze-qty lookup failed for {symbol}: {e}")

    with _sym_meta_guard:
        if len(_sym_meta_cache) > 512:
            _sym_meta_cache.clear()
        _sym_meta_cache[key] = (now_mono + _SYM_META_TTL_SEC, lotsize, freeze)
    return lotsize, freeze


def _validate_quantity(symbol: str, exchange: str, quantity: int) -> str | None:
    """Validate order quantity against the symbol's lot size server-side.

    Enforces the lot cap (MAX_LOTS) regardless of whether the client supplied
    `lots`, requires the quantity to be a whole number of lots, and rejects
    quantities above the exchange freeze limit. Returns an error string, or None
    if the quantity is valid.
    """
    lotsize, freeze = _get_symbol_meta_cached(symbol, exchange)
    if lotsize <= 0:
        return f"Unknown symbol or lot size unavailable: {symbol}"

    if quantity % lotsize != 0:
        return f"quantity must be a whole number of lots (lot size {lotsize})"
    if quantity > MAX_LOTS * lotsize:
        return f"quantity exceeds the {MAX_LOTS}-lot cap"

    if freeze > 0 and quantity > freeze:
        return f"quantity exceeds the exchange freeze limit ({freeze})"

    return None


def _fast_exit_positionbook(
    mode: str,
    api_key: str,
    auth_token=None,
    broker=None,
):
    """Fetch position quantities without slow LTP/holdings backfill when on live Kotak.

    Exit guards (`close_leg`, `close_all`, locked-account exit check) only need
    live open quantities (`symbol`, `exchange`, `product`, `quantity`), not P&L
    quotes. Kotak's standard `get_positions` runs `_backfill_ltp` (an extra
    `get_multiquotes` HTTP roundtrip) + `_backfill_carry_cost`; reading raw
    Kotak positions directly cuts 100-300ms off every Exit click while falling
    back cleanly to `get_positionbook` for Sandbox and all other brokers.
    """
    from services.positionbook_service import get_positionbook

    if mode == "live" and api_key:
        try:
            from database.auth_db import get_auth_token_broker

            resolved_token, resolved_broker = get_auth_token_broker(api_key)
            eff_broker = (broker or resolved_broker or "").strip().lower()
            eff_token = auth_token or resolved_token
            if eff_broker == "kotak" and eff_token:
                from broker.kotak.api.order_api import get_api_response
                from broker.kotak.mapping.order_data import (
                    map_position_data,
                    transform_positions_data,
                )

                raw = get_api_response("/quick/user/positions", eff_token)
                if isinstance(raw, dict):
                    if raw.get("status") == "error":
                        return (
                            False,
                            {"status": "error", "message": raw.get("message", "Error fetching positions")},
                            500,
                        )
                    mapped = map_position_data(raw)
                    transformed = transform_positions_data(mapped)
                    return True, {"status": "success", "data": transformed}, 200
        except Exception as e:
            logger.debug("Fast Kotak position lookup fell back to standard positionbook: %s", e)

    return get_positionbook(api_key=api_key, auth_token=auth_token, broker=broker)


@scalping_bp.route("/scalping/api/order", methods=["POST"])
@check_session_validity
@track_latency("PLACE")
def order():
    """Place a single MARKET order for a scalping leg (BUY/SELL CE/PE)."""
    data = request.get_json(silent=True) or {}

    symbol = (data.get("symbol") or "").strip()
    exchange = (data.get("exchange") or "").strip().upper()
    action = (data.get("action") or "").strip().upper()
    product = (data.get("product") or "MIS").strip().upper()

    try:
        quantity = int(data.get("quantity", 0))
    except (TypeError, ValueError):
        quantity = 0

    # `lots` is sent on manual entry orders so the lot cap can be enforced
    # server-side. SL auto-exits omit it (they close a raw position quantity).
    lots = data.get("lots")

    if not symbol:
        return jsonify({"status": "error", "message": "symbol is required"}), 400
    if exchange not in VALID_ORDER_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400
    if action not in VALID_ACTIONS:
        return jsonify({"status": "error", "message": f"Invalid action: {action}"}), 400
    if product not in _allowed_products(exchange):
        return jsonify({"status": "error", "message": f"Invalid product for {exchange}: {product}"}), 400
    if quantity <= 0:
        return jsonify({"status": "error", "message": "quantity must be positive"}), 400
    if quantity > MAX_ORDER_QUANTITY:
        return jsonify({"status": "error", "message": "quantity exceeds the safety limit"}), 400

    if _is_derivative(exchange):
        # Derivatives trade in lots: enforce the lot cap + lot-size multiple + freeze.
        if lots is not None:
            try:
                lots = int(lots)
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": "lots must be an integer"}), 400
            if lots < 1 or lots > MAX_LOTS:
                return jsonify(
                    {"status": "error", "message": f"lots must be between 1 and {MAX_LOTS}"}
                ), 400
        qty_err = _validate_quantity(symbol, exchange, quantity)
        if qty_err:
            return jsonify({"status": "error", "message": qty_err}), 400
    # Equity (NSE/BSE) trades in whole shares; quantity bounds above are sufficient.

    auth_token, broker, api_key, err, code = _resolve_session_auth()
    if err:
        return jsonify(err), code

    mode = _current_mode()
    from database.scalping_db import get_or_create_daily_risk_state, mark_first_trade_placed, track_symbol

    risk_state = get_or_create_daily_risk_state(mode=mode)
    from services.place_order_service import place_order

    order_data = {
        "strategy": SCALPING_STRATEGY,
        "symbol": symbol,
        "exchange": exchange,
        "action": action,
        "pricetype": "MARKET",
        "product": product,
        "quantity": quantity,
    }

    prefetched_quote = None
    ltp_raw = data.get("ltp")
    if ltp_raw is not None:
        try:
            ltp_val = float(ltp_raw)
            if ltp_val > 0:
                prefetched_quote = {"ltp": ltp_val}
        except (TypeError, ValueError):
            prefetched_quote = None

    if risk_state.get("is_locked"):
        from services.scalping_risk_guard import is_reducing_order

        # Lock per-leg so concurrent exit requests when account is locked cannot both pass is_reducing_order
        with _get_exit_leg_lock(mode, symbol, exchange, product):
            allowing_exit = False
            ok_p, posresp, _ = _fast_exit_positionbook(
                mode=mode, api_key=api_key, auth_token=auth_token, broker=broker
            )
            if ok_p and isinstance(posresp, dict) and isinstance(posresp.get("data"), list):
                allowing_exit = is_reducing_order(
                    symbol, exchange, product, action, quantity, posresp["data"]
                )
            if not allowing_exit:
                reason = risk_state.get("lock_reason") or "Daily risk limit reached"
                return jsonify(
                    {
                        "status": "error",
                        "locked": True,
                        "message": f"Account locked for today: {reason}",
                        "risk_guard": risk_state,
                    }
                ), 403
            success, response, status_code = place_order(
                order_data=order_data,
                api_key=api_key,
                auth_token=auth_token,
                broker=broker,
                prefetched_quote=prefetched_quote,
            )
    else:
        success, response, status_code = place_order(
            order_data=order_data,
            api_key=api_key,
            auth_token=auth_token,
            broker=broker,
            prefetched_quote=prefetched_quote,
        )

    # Record this instrument in the scalping list and clear recent-exit dedupe on new fills.
    if success:
        with _exit_locks_guard:
            _recent_full_exits.pop((mode, exchange, symbol, product), None)
        # Idempotent database check on every acknowledgement, even after a
        # same-day reset or a write in a different worker.
        if not track_symbol(symbol, exchange, product, mode=mode):
            logger.error("Order accepted but Scalper tracking failed. Check account positions.")
        if not risk_state.get("first_trade_placed"):
            mark_first_trade_placed(mode=mode)
        try:
            from services.scalping_risk_monitor_service import get_scalping_risk_monitor

            get_scalping_risk_monitor()._trigger_risk_resync(mode, api_key, auth_token, broker)
        except Exception:
            pass
    return jsonify(response), status_code


def _reducing_exit(symbol, exchange, product, action, quantity, auth_token, broker, api_key):
    """Freeze-safe, whole-lot risk-reducing exit. Returns (success, response, code).

    Bypasses the entry lot cap (a stop-loss / close must flatten any size), requires
    whole-lot quantities for derivatives, and splits into freeze-sized whole-lot
    chunks so no single order exceeds the exchange freeze limit. Used by both
    close_leg (single) and close_all (per scalping position).
    """
    split_chunk = 0  # max whole-lot quantity per order (0 => no chunking)
    if _is_derivative(exchange):
        from database.symbol import SymToken
        from database.symbol import db_session as symbol_session

        rec = (
            symbol_session.query(SymToken)
            .filter(SymToken.symbol == symbol, SymToken.exchange == exchange)
            .first()
        )
        if not rec or not rec.lotsize or rec.lotsize <= 0:
            return False, {"status": "error", "message": f"Unknown symbol: {symbol}"}, 400
        lotsize = rec.lotsize
        if quantity % lotsize != 0:
            return (
                False,
                {"status": "error", "message": f"quantity must be a whole number of lots ({lotsize})"},
                400,
            )

        # Whole-lot freeze cap: floor(freeze / lotsize) * lotsize (NIFTY 1800/65 =>
        # 27 lots = 1755). Unknown freeze (non-NFO default / cache empty) falls back
        # to a conservative MAX_LOTS-lot chunk so exits never exceed the real freeze.
        freeze = 0
        try:
            from database.qty_freeze_db import get_freeze_qty_for_option

            raw_freeze = get_freeze_qty_for_option(symbol, exchange) or 0
            freeze = (raw_freeze // lotsize) * lotsize if raw_freeze else 0
        except Exception as e:
            logger.warning(f"Scalping exit freeze lookup failed for {symbol}: {e}")
        split_chunk = freeze if freeze > 0 else MAX_LOTS * lotsize

    if split_chunk and quantity > split_chunk:
        from services.split_order_service import split_order

        split_data = {
            "strategy": SCALPING_STRATEGY,
            "symbol": symbol,
            "exchange": exchange,
            "action": action,
            "quantity": quantity,
            "splitsize": split_chunk,
            "pricetype": "MARKET",
            "product": product,
        }
        return split_order(
            split_data=split_data, api_key=api_key, auth_token=auth_token, broker=broker
        )

    from services.place_order_service import place_order

    order_data = {
        "strategy": SCALPING_STRATEGY,
        "symbol": symbol,
        "exchange": exchange,
        "action": action,
        "pricetype": "MARKET",
        "product": product,
        "quantity": quantity,
    }
    return place_order(
        order_data=order_data, api_key=api_key, auth_token=auth_token, broker=broker
    )


def _cleanup_leg_exit_rules(symbol: str, exchange: str, product: str, mode: str) -> None:
    from database.scalping_db import delete_index_triggers_for_leg, delete_sl_state

    changed = delete_sl_state(symbol, exchange, product, mode=mode)
    cleared_triggers = delete_index_triggers_for_leg(symbol, exchange, product, mode=mode)
    if cleared_triggers:
        changed = True
        try:
            from extensions import socketio

            for tr in cleared_triggers:
                socketio.emit(
                    "scalping_index_trigger_update",
                    {
                        "symbol": tr["symbol"],
                        "exchange": tr["exchange"],
                        "leg_symbol": tr["leg_symbol"],
                        "leg_exchange": tr["leg_exchange"],
                        "leg_product": tr["leg_product"],
                        "cleared": True,
                    },
                )
        except Exception:
            pass
    if changed:
        _notify_risk_monitor()


@scalping_bp.route("/scalping/api/close_leg", methods=["POST"])
@check_session_validity
@track_latency("CLOSE")
def close_leg():
    """Risk-reducing single-leg exit guarded against duplicate/oversized clicks."""
    data = request.get_json(silent=True) or {}
    symbol = (data.get("symbol") or "").strip()
    exchange = (data.get("exchange") or "").strip().upper()
    action = (data.get("action") or "").strip().upper()
    product = (data.get("product") or "NRML").strip().upper()
    half = bool(data.get("half"))

    try:
        quantity = int(data.get("quantity", 0))
    except (TypeError, ValueError):
        quantity = 0

    if not symbol:
        return jsonify({"status": "error", "message": "symbol is required"}), 400
    if exchange not in VALID_ORDER_EXCHANGES:
        return jsonify({"status": "error", "message": f"Invalid exchange: {exchange}"}), 400
    if action not in VALID_ACTIONS:
        return jsonify({"status": "error", "message": f"Invalid action: {action}"}), 400
    if product not in _allowed_products(exchange):
        return jsonify({"status": "error", "message": f"Invalid product for {exchange}: {product}"}), 400
    if not half and quantity <= 0:
        return jsonify({"status": "error", "message": "quantity must be positive"}), 400
    if quantity > MAX_ORDER_QUANTITY:
        return jsonify({"status": "error", "message": "quantity exceeds the safety limit"}), 400

    auth_token, broker, api_key, err, code = _resolve_session_auth()
    if err:
        return jsonify(err), code

    mode = _current_mode()
    leg_key = (mode, exchange, symbol, product)
    leg_lock = _get_exit_leg_lock(mode, symbol, exchange, product)

    with leg_lock:
        now_mono = time.monotonic()
        with _exit_locks_guard:
            last_full = _recent_full_exits.get(leg_key)
        if last_full is not None and (now_mono - last_full) < _EXIT_DEDUPE_SEC:
            return jsonify(
                {
                    "status": "success",
                    "message": "Exit already processed",
                    "already_closed": True,
                }
            ), 200

        ok_pos, pos_resp, _pc = _fast_exit_positionbook(
            mode=mode, api_key=api_key, auth_token=auth_token, broker=broker
        )
        if not ok_pos or not isinstance(pos_resp, dict) or not isinstance(pos_resp.get("data"), list):
            msg = (
                pos_resp.get("message")
                if isinstance(pos_resp, dict)
                else "positionbook unavailable"
            )
            return jsonify(
                {"status": "error", "message": f"Could not verify live position: {msg}"}
            ), 502

        live_qty = 0
        for p in pos_resp["data"]:
            if (
                p.get("symbol") == symbol
                and (p.get("exchange") or "").upper() == exchange
                and (p.get("product") or "").upper() == product
            ):
                try:
                    live_qty = int(float(p.get("quantity") or 0))
                except (TypeError, ValueError):
                    live_qty = 0
                break

        if live_qty == 0:
            _cleanup_leg_exit_rules(symbol, exchange, product, mode)
            return jsonify(
                {
                    "status": "success",
                    "message": "Position already closed",
                    "already_closed": True,
                }
            ), 200

        is_reducing = (live_qty > 0 and action == "SELL") or (live_qty < 0 and action == "BUY")
        if not is_reducing:
            return jsonify(
                {
                    "status": "error",
                    "message": "Exit refused: order would not reduce live position",
                }
            ), 409

        if half:
            lotsize = 1
            if _is_derivative(exchange):
                from database.symbol import SymToken
                from database.symbol import db_session as symbol_session

                rec = (
                    symbol_session.query(SymToken)
                    .filter(SymToken.symbol == symbol, SymToken.exchange == exchange)
                    .first()
                )
                if not rec or not rec.lotsize or rec.lotsize <= 0:
                    return jsonify({"status": "error", "message": f"Unknown symbol: {symbol}"}), 400
                lotsize = int(rec.lotsize)
            total_lots = abs(live_qty) // lotsize
            if total_lots < 2:
                return jsonify(
                    {"status": "error", "message": "Need at least 2 lots to exit 50%"}
                ), 400
            safe_qty = (total_lots // 2) * lotsize
        else:
            safe_qty = min(quantity, abs(live_qty))
        success, response, status_code = _reducing_exit(
            symbol, exchange, product, action, safe_qty, auth_token, broker, api_key
        )
        if success:
            if safe_qty >= abs(live_qty):
                with _exit_locks_guard:
                    _recent_full_exits[leg_key] = time.monotonic()
                _cleanup_leg_exit_rules(symbol, exchange, product, mode)
            try:
                from services.scalping_risk_monitor_service import get_scalping_risk_monitor

                get_scalping_risk_monitor()._trigger_risk_resync(
                    mode, api_key, auth_token, broker
                )
            except Exception:
                pass
        return jsonify(response), status_code


def execute_scalping_close_all(
    mode: str,
    api_key: str,
    auth_token=None,
    broker=None,
) -> tuple[bool, dict, int]:
    """Close all open scalping positions for `mode`, clear SL/Spot triggers, freeze-safe."""
    from database.scalping_db import clear_index_triggers, delete_sl_state, get_tracked_symbols

    with _close_all_lock:
        tracked = get_tracked_symbols(mode=mode)
        if not tracked:
            return (
                True,
                {"status": "success", "message": "No scalping positions to close", "results": []},
                200,
            )

        ok, posresp, _pc = _fast_exit_positionbook(
            mode=mode, api_key=api_key, auth_token=auth_token, broker=broker
        )
        if not ok or not isinstance(posresp, dict):
            msg = posresp.get("message") if isinstance(posresp, dict) else "positionbook unavailable"
            return (
                False,
                {"status": "error", "message": f"Could not fetch positions to close: {msg}"},
                502,
            )
        positions = posresp.get("data") or []
        posmap = {}
        for p in positions:
            key = (p.get("symbol"), (p.get("exchange") or "").upper(), (p.get("product") or "").upper())
            try:
                posmap[key] = int(float(p.get("quantity") or 0))
            except (TypeError, ValueError):
                posmap[key] = 0

        results = []
        closed = 0
        any_failed = False
        cleared_sl = False
        for t in tracked:
            ex = t["exchange"].upper()
            pr = t["product"].upper()
            sym = t["symbol"]
            leg_lock = _get_exit_leg_lock(mode, sym, ex, pr)
            leg_key = (mode, ex, sym, pr)
            with leg_lock:
                netqty = posmap.get((sym, ex, pr), 0)
                if netqty == 0:
                    if delete_sl_state(sym, ex, pr, mode=mode):
                        cleared_sl = True
                    continue
                with _exit_locks_guard:
                    last_full = _recent_full_exits.get(leg_key)
                if last_full is not None and (time.monotonic() - last_full) < _EXIT_DEDUPE_SEC:
                    continue
                exit_action = "SELL" if netqty > 0 else "BUY"
                ok2, resp2, _c = _reducing_exit(
                    sym, ex, pr, exit_action, abs(netqty),
                    auth_token, broker, api_key,
                )
                results.append(
                    {
                        "symbol": sym,
                        "status": "success" if ok2 else "error",
                        "message": resp2.get("message") if isinstance(resp2, dict) else None,
                    }
                )
                if ok2:
                    closed += 1
                    with _exit_locks_guard:
                        _recent_full_exits[leg_key] = time.monotonic()
                    if delete_sl_state(sym, ex, pr, mode=mode):
                        cleared_sl = True
                else:
                    any_failed = True

        if not any_failed:
            cleared_triggers = clear_index_triggers(mode=mode)
            if cleared_triggers:
                cleared_sl = True
                try:
                    from extensions import socketio

                    for tr in cleared_triggers:
                        socketio.emit(
                            "scalping_index_trigger_update",
                            {
                                "symbol": tr["symbol"],
                                "exchange": tr["exchange"],
                                "leg_symbol": tr["leg_symbol"],
                                "leg_exchange": tr["leg_exchange"],
                                "leg_product": tr["leg_product"],
                                "cleared": True,
                            },
                        )
                except Exception:
                    pass
        else:
            from database.scalping_db import delete_index_triggers_for_leg

            for r_item in results:
                if r_item.get("status") == "success":
                    for t in tracked:
                        if t["symbol"] == r_item.get("symbol"):
                            if delete_index_triggers_for_leg(
                                t["symbol"], t["exchange"].upper(), t["product"].upper(), mode=mode
                            ):
                                cleared_sl = True

        if cleared_sl:
            _notify_risk_monitor()

        if any_failed:
            return (
                False,
                {
                    "status": "error",
                    "message": f"Closed {closed} position(s); one or more exits failed",
                    "results": results,
                },
                502,
            )

        return (
            True,
            {"status": "success", "message": f"Closed {closed} scalping position(s)", "results": results},
            200,
        )


@scalping_bp.route("/scalping/api/close_all", methods=["POST"])
@check_session_validity
@track_latency("CLOSE")
def close_all():
    """Close only the SCALPING strategy's open positions (F6), each freeze-safe."""
    auth_token, broker, api_key, err, code = _resolve_session_auth()
    if err:
        return jsonify(err), code

    mode = _current_mode()
    ok, body, status_code = execute_scalping_close_all(
        mode=mode, api_key=api_key, auth_token=auth_token, broker=broker
    )
    if ok:
        try:
            from services.scalping_risk_monitor_service import get_scalping_risk_monitor

            get_scalping_risk_monitor()._trigger_risk_resync(mode, api_key, auth_token, broker)
        except Exception:
            pass
    return jsonify(body), status_code


@scalping_bp.route("/scalping/api/cancel_all", methods=["POST"])
@check_session_validity
@track_latency("CANCEL_ALL")
def cancel_all():
    """Cancel all open orders (F7)."""
    auth_token, broker, api_key, err, code = _resolve_session_auth()
    if err:
        return jsonify(err), code

    from services.cancel_all_order_service import cancel_all_orders

    success, response, status_code = cancel_all_orders(
        order_data={}, api_key=api_key, auth_token=auth_token, broker=broker
    )
    return jsonify(response), status_code


def _recover_sandbox_positions(user, tracked_rows):
    """Only adopt open legs fully explained by the signed-in user's Scalper fills."""
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from database.sandbox_db import SandboxPositions as P, SandboxTrades as T, engine
    from database.scalping_db import track_symbol

    known = {(r["symbol"], r["exchange"], r["product"]) for r in tracked_rows}
    with Session(engine) as db:
        positions = db.execute(
            select(P.symbol, P.exchange, P.product, P.quantity)
            .where(P.user_id == user, P.quantity != 0)
        ).all()
        for symbol, exchange, product, quantity in positions:
            if (symbol, exchange, product) in known:
                continue
            fills = db.execute(
                select(T.strategy, T.action, T.quantity).where(
                    T.user_id == user, T.symbol == symbol, T.exchange == exchange,
                    T.product == product
                )
            ).all()
            if not fills or any(
                strategy != SCALPING_STRATEGY or action not in ("BUY", "SELL") or qty <= 0
                for strategy, action, qty in fills
            ):
                continue
            signed = sum(qty if action == "BUY" else -qty for _, action, qty in fills)
            if signed != quantity:
                continue
            if track_symbol(symbol, exchange, product, mode="analyze"):
                tracked_rows.append(dict(symbol=symbol, exchange=exchange, product=product, mode="analyze"))


@scalping_bp.route("/scalping/api/tracked", methods=["GET"])
@check_session_validity
def tracked():
    """Report the authoritative list and reconcile proven missing sandbox legs."""
    from database.scalping_db import get_tracked_symbols

    mode = _current_mode()
    rows = get_tracked_symbols(mode=mode)
    if mode == "analyze" and session.get("user"):
        try:
            _recover_sandbox_positions(session["user"], rows)
        except Exception:
            logger.exception("Sandbox position reconciliation failed")
    return jsonify({"status": "success", "data": rows}), 200, {"Cache-Control": "no-store"}


@scalping_bp.route("/scalping/api/tracked", methods=["DELETE"])
@check_session_validity
def reset_tracked():
    """Clear the scalping list (e.g. session/day reset)."""
    from database.scalping_db import clear_tracked_symbols

    mode = _current_mode()
    return jsonify({"status": "success", "cleared": clear_tracked_symbols(mode=mode)})


@scalping_bp.route("/scalping/api/sl", methods=["GET"])
@check_session_validity
def get_sl_states():
    """Return active stop-loss states to rehydrate the terminal on load."""
    from database.scalping_db import get_active_sl_states

    return jsonify({"status": "success", "data": get_active_sl_states(mode=_current_mode())})


@scalping_bp.route("/scalping/api/sl", methods=["POST"])
@check_session_validity
def upsert_sl():
    """Create or update the stop-loss config for a (symbol, exchange, product) leg."""
    from database.scalping_db import upsert_sl_state

    data = request.get_json(silent=True) or {}
    symbol = (data.get("symbol") or "").strip()
    exchange = (data.get("exchange") or "").strip().upper()
    product = (data.get("product") or "").strip().upper()

    # Product must be valid FOR THIS EXCHANGE (e.g. reject CNC on NFO/BFO/MCX/CDS) so
    # we never persist an SL leg the exit path can't actually place.
    if not symbol or exchange not in VALID_ORDER_EXCHANGES or product not in _allowed_products(exchange):
        return jsonify({"status": "error", "message": "Invalid symbol/exchange/product"}), 400

    # Validate the side and coerce/range-check numeric fields so the browser SL
    # engine can never persist corrupt values (negative qty, NaN/inf prices).
    side = (data.get("side") or "BUY").strip().upper()
    if side not in VALID_ACTIONS:
        return jsonify({"status": "error", "message": f"Invalid side: {side}"}), 400

    try:
        quantity = int(data.get("quantity", 0) or 0)
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "quantity must be an integer"}), 400
    if quantity < 0 or quantity > MAX_ORDER_QUANTITY:
        return jsonify({"status": "error", "message": "quantity out of range"}), 400

    cleaned = {
        "symbol": symbol,
        "exchange": exchange,
        "product": product,
        "mode": _current_mode(),  # segregate sandbox vs live SLs
        "side": side,
        "quantity": quantity,
    }
    for field in ("entry_price", "initial_sl", "trailing_step", "highest_price",
                  "lowest_price", "current_sl", "target"):
        if field in data:
            raw_f = data.get(field)
            if raw_f is None:
                if field in ("target", "trailing_step"):
                    cleaned[field] = 0.0
                continue
            try:
                val = float(raw_f)
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": f"{field} must be a number"}), 400
            if not math.isfinite(val) or val < 0:
                return jsonify({"status": "error", "message": f"{field} out of range"}), 400
            cleaned[field] = val
    if "trailing_enabled" in data:
        cleaned["trailing_enabled"] = bool(data["trailing_enabled"])
    if "is_active" in data:
        cleaned["is_active"] = bool(data["is_active"])

    result = upsert_sl_state(cleaned)
    if result is None:
        return jsonify({"status": "error", "message": "Failed to save SL state"}), 500
    _notify_risk_monitor()
    return jsonify({"status": "success", "data": result})


@scalping_bp.route("/scalping/api/sl", methods=["DELETE"])
@check_session_validity
def delete_sl():
    """Remove the stop-loss state for a leg (position closed or SL cleared)."""
    from database.scalping_db import delete_sl_state

    data = request.get_json(silent=True) or {}
    symbol = (data.get("symbol") or "").strip()
    exchange = (data.get("exchange") or "").strip().upper()
    product = (data.get("product") or "").strip().upper()

    if not symbol or exchange not in VALID_ORDER_EXCHANGES or product not in _allowed_products(exchange):
        return jsonify({"status": "error", "message": "Invalid symbol/exchange/product"}), 400

    deleted = delete_sl_state(symbol, exchange, product, mode=_current_mode())
    _notify_risk_monitor()
    return jsonify({"status": "success", "deleted": deleted})


@scalping_bp.route("/scalping/api/index_trigger", methods=["GET"])
@check_session_validity
def get_index_triggers():
    """Return active index/underlying spot triggers to rehydrate charts on load."""
    from database.scalping_db import get_active_index_triggers

    return jsonify({"status": "success", "data": get_active_index_triggers(mode=_current_mode())})


@scalping_bp.route("/scalping/api/index_trigger", methods=["POST"])
@check_session_validity
def upsert_index_trigger_route():
    """Create or update an index/spot trigger for a specific open position leg."""
    from database.scalping_db import delete_index_trigger, upsert_index_trigger

    data = request.get_json(silent=True) or {}
    symbol = (data.get("symbol") or "").strip().upper()
    exchange = (data.get("exchange") or "").strip().upper()
    leg_symbol = (data.get("leg_symbol") or "").strip()
    leg_exchange = (data.get("leg_exchange") or "").strip().upper()
    leg_product = (data.get("leg_product") or "").strip().upper()
    leg_side = (data.get("leg_side") or "BUY").strip().upper()
    if (
        not symbol
        or exchange not in VALID_INDEX_EXCHANGES
        or not leg_symbol
        or leg_exchange not in VALID_ORDER_EXCHANGES
        or leg_product not in _allowed_products(leg_exchange)
        or leg_side not in VALID_ACTIONS
    ):
        return jsonify({"status": "error", "message": "Invalid spot trigger parameters"}), 400

    parsed: dict[str, float | None] = {"high_target": None, "low_stop": None}
    for field in ("high_target", "low_stop"):
        raw = data.get(field)
        if raw is not None and raw != "":
            try:
                val = float(raw)
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": f"{field} must be a number"}), 400
            if not math.isfinite(val) or val < 0:
                return jsonify({"status": "error", "message": f"{field} out of range"}), 400
            parsed[field] = val if val > 0 else None

    high_val = parsed["high_target"]
    low_val = parsed["low_stop"]
    if high_val is not None and low_val is not None and high_val <= low_val:
        return (
            jsonify({"status": "error", "message": "Upper spot trigger must be above lower spot trigger"}),
            400,
        )

    mode = _current_mode()
    if high_val is None and low_val is None:
        delete_index_trigger(symbol, exchange, leg_symbol, leg_exchange, leg_product, mode=mode)
        _notify_risk_monitor()
        return jsonify(
            {
                "status": "success",
                "data": {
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
                },
            }
        )

    result = upsert_index_trigger(
        {
            "symbol": symbol,
            "exchange": exchange,
            "leg_symbol": leg_symbol,
            "leg_exchange": leg_exchange,
            "leg_product": leg_product,
            "leg_side": leg_side,
            "mode": mode,
            "high_target": high_val,
            "low_stop": low_val,
            "is_active": True,
        }
    )
    if result is None:
        return jsonify({"status": "error", "message": "Failed to save index trigger"}), 500
    _notify_risk_monitor()
    return jsonify({"status": "success", "data": result})


@scalping_bp.route("/scalping/api/index_trigger", methods=["DELETE"])
@check_session_validity
def delete_index_trigger_route():
    """Remove an index/spot trigger for a specific leg."""
    from database.scalping_db import delete_index_trigger

    data = request.get_json(silent=True) or {}
    symbol = (data.get("symbol") or "").strip().upper()
    exchange = (data.get("exchange") or "").strip().upper()
    leg_symbol = (data.get("leg_symbol") or "").strip()
    leg_exchange = (data.get("leg_exchange") or "").strip().upper()
    leg_product = (data.get("leg_product") or "").strip().upper()
    if (
        not symbol
        or exchange not in VALID_INDEX_EXCHANGES
        or not leg_symbol
        or leg_exchange not in VALID_ORDER_EXCHANGES
        or leg_product not in _allowed_products(leg_exchange)
    ):
        return jsonify({"status": "error", "message": "Invalid spot trigger parameters"}), 400

    deleted = delete_index_trigger(
        symbol, exchange, leg_symbol, leg_exchange, leg_product, mode=_current_mode()
    )
    _notify_risk_monitor()
    return jsonify({"status": "success", "deleted": deleted})


def _resolve_atm_option_contract(
    underlying: str, fo_exchange: str, expiry_date: str, option_type: str, spot_ltp: float
) -> tuple[dict | None, str | None]:
    """Resolve the ATM CE/PE trading symbol and lotsize directly from local DB/cache."""
    from database.symbol import SymToken
    from database.symbol import db_session as symbol_session
    from services.option_symbol_service import (
        construct_option_symbol,
        find_atm_strike_from_actual,
        get_available_strikes,
    )

    exp = _normalize_expiry(expiry_date)
    base_underlying = underlying.strip().upper()
    strikes = get_available_strikes(base_underlying, exp, option_type, fo_exchange)
    if not strikes:
        stripped = re.sub(r"\d{2}[A-Z]{3}\d{2}FUT$", "", base_underlying)
        if stripped == base_underlying and base_underlying.endswith("FUT"):
            stripped = base_underlying[:-3]
        if stripped and stripped != base_underlying:
            strikes = get_available_strikes(stripped, exp, option_type, fo_exchange)
            if strikes:
                base_underlying = stripped
    if not strikes:
        return None, f"No strikes found for {underlying} {exp} ({fo_exchange})"
    atm = find_atm_strike_from_actual(spot_ltp, strikes)
    if atm is None:
        return None, f"Could not determine ATM strike for {base_underlying}"
    opt_sym = construct_option_symbol(base_underlying, exp, atm, option_type)
    rec = (
        symbol_session.query(SymToken)
        .filter(SymToken.symbol == opt_sym, SymToken.exchange == fo_exchange)
        .first()
    )
    if not rec or not rec.lotsize or rec.lotsize <= 0:
        return None, f"Lotsize unavailable for {opt_sym} ({fo_exchange})"
    return {
        "symbol": opt_sym,
        "exchange": fo_exchange,
        "strike": atm,
        "lotsize": int(rec.lotsize),
    }, None


def _place_entry_buy(
    symbol: str, exchange: str, product: str, quantity: int, auth_token, broker, api_key
):
    """Freeze-safe BUY MARKET execution for server-side Spot Auto-Entry."""
    split_chunk = 0
    if _is_derivative(exchange):
        from database.symbol import SymToken
        from database.symbol import db_session as symbol_session

        rec = (
            symbol_session.query(SymToken)
            .filter(SymToken.symbol == symbol, SymToken.exchange == exchange)
            .first()
        )
        if not rec or not rec.lotsize or rec.lotsize <= 0:
            return False, {"status": "error", "message": f"Unknown symbol: {symbol}"}, 400
        lotsize = int(rec.lotsize)
        freeze = 0
        try:
            from database.qty_freeze_db import get_freeze_qty_for_option

            raw_freeze = get_freeze_qty_for_option(symbol, exchange) or 0
            freeze = (raw_freeze // lotsize) * lotsize if raw_freeze else 0
        except Exception:
            pass
        split_chunk = freeze if freeze > 0 else MAX_LOTS * lotsize

    if split_chunk and quantity > split_chunk:
        from services.split_order_service import split_order

        split_data = {
            "strategy": SCALPING_STRATEGY,
            "symbol": symbol,
            "exchange": exchange,
            "action": "BUY",
            "quantity": quantity,
            "splitsize": split_chunk,
            "pricetype": "MARKET",
            "product": product,
        }
        return split_order(
            split_data=split_data, api_key=api_key, auth_token=auth_token, broker=broker
        )

    from services.place_order_service import place_order

    order_data = {
        "strategy": SCALPING_STRATEGY,
        "symbol": symbol,
        "exchange": exchange,
        "action": "BUY",
        "pricetype": "MARKET",
        "product": product,
        "quantity": quantity,
    }
    return place_order(
        order_data=order_data, api_key=api_key, auth_token=auth_token, broker=broker
    )


@scalping_bp.route("/scalping/api/index_entry", methods=["GET"])
@check_session_validity
def get_index_entries():
    """Return active Spot Auto-Entry lines to rehydrate the index chart."""
    from database.scalping_db import get_active_index_entries

    return jsonify({"status": "success", "data": get_active_index_entries(mode=_current_mode())})


@scalping_bp.route("/scalping/api/index_entry", methods=["POST"])
@check_session_validity
def upsert_index_entry_route():
    """Create or update a Spot Auto-Entry line (+ optional pre-set Spot SL/TP lines)."""
    import uuid
    from database.scalping_db import get_or_create_daily_risk_state, upsert_index_entry

    mode = _current_mode()
    risk_state = get_or_create_daily_risk_state(mode=mode)
    if risk_state.get("is_locked"):
        reason = risk_state.get("lock_reason") or "Daily risk limit reached"
        return jsonify(
            {
                "status": "error",
                "locked": True,
                "message": f"Account locked for today: {reason}",
                "risk_guard": risk_state,
            }
        ), 403

    data = request.get_json(silent=True) or {}
    entry_id = (data.get("entry_id") or "").strip()[:64] or uuid.uuid4().hex[:16]
    symbol = (data.get("symbol") or "").strip().upper()
    exchange = (data.get("exchange") or "").strip().upper()
    fo_exchange = (data.get("fo_exchange") or "").strip().upper()
    expiry = _normalize_expiry((data.get("expiry") or "").strip().upper())
    option_type = (data.get("option_type") or "").strip().upper()
    product = (data.get("product") or "NRML").strip().upper()
    trigger_dir = (data.get("trigger_dir") or "above").strip().lower()

    if (
        not symbol
        or exchange not in VALID_INDEX_EXCHANGES
        or fo_exchange not in VALID_LEG_EXCHANGES
        or not expiry
        or option_type not in ("CE", "PE")
        or product not in _allowed_products(fo_exchange)
        or trigger_dir not in ("above", "below")
    ):
        return jsonify({"status": "error", "message": "Invalid spot entry parameters"}), 400

    try:
        lots = int(data.get("lots", 1))
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "lots must be an integer"}), 400
    if lots < 1 or lots > MAX_LOTS:
        return jsonify({"status": "error", "message": f"lots must be between 1 and {MAX_LOTS}"}), 400

    try:
        trigger_price = float(data.get("trigger_price") or 0)
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "trigger_price must be a number"}), 400
    if not math.isfinite(trigger_price) or trigger_price <= 0:
        return jsonify({"status": "error", "message": "trigger_price must be positive"}), 400

    parsed_opt: dict[str, float | None] = {"sl_price": None, "tp_price": None}
    for field in ("sl_price", "tp_price"):
        raw = data.get(field)
        if raw is not None and raw != "":
            try:
                val = float(raw)
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": f"{field} must be a number"}), 400
            if not math.isfinite(val) or val < 0:
                return jsonify({"status": "error", "message": f"{field} out of range"}), 400
            parsed_opt[field] = val if val > 0 else None

    sl_val = parsed_opt["sl_price"]
    tp_val = parsed_opt["tp_price"]
    if option_type == "CE":
        if sl_val is not None and sl_val >= trigger_price:
            return jsonify({"status": "error", "message": "Call Spot SL must stay below entry level"}), 400
        if tp_val is not None and tp_val <= trigger_price:
            return jsonify({"status": "error", "message": "Call Spot TP must stay above entry level"}), 400
    else:
        if sl_val is not None and sl_val <= trigger_price:
            return jsonify({"status": "error", "message": "Put Spot SL must stay above entry level"}), 400
        if tp_val is not None and tp_val >= trigger_price:
            return jsonify({"status": "error", "message": "Put Spot TP must stay below entry level"}), 400

    result = upsert_index_entry(
        {
            "entry_id": entry_id,
            "symbol": symbol,
            "exchange": exchange,
            "fo_exchange": fo_exchange,
            "expiry": expiry,
            "option_type": option_type,
            "product": product,
            "lots": lots,
            "trigger_price": trigger_price,
            "trigger_dir": trigger_dir,
            "sl_price": sl_val,
            "tp_price": tp_val,
            "mode": _current_mode(),
            "is_active": True,
        }
    )
    if result is None:
        return jsonify({"status": "error", "message": "Failed to save spot entry"}), 500
    _notify_risk_monitor()
    return jsonify({"status": "success", "data": result})


@scalping_bp.route("/scalping/api/index_entry", methods=["DELETE"])
@check_session_validity
def delete_index_entry_route():
    """Remove a pending Spot Auto-Entry line."""
    from database.scalping_db import delete_index_entry

    data = request.get_json(silent=True) or {}
    entry_id = (data.get("entry_id") or "").strip()[:64]
    if not entry_id:
        return jsonify({"status": "error", "message": "entry_id is required"}), 400
    deleted = delete_index_entry(entry_id, mode=_current_mode())
    _notify_risk_monitor()
    return jsonify({"status": "success", "deleted": deleted})


@scalping_bp.route("/scalping/api/risk_guard", methods=["GET"])
@check_session_validity
def get_risk_guard_route():
    """Return server-enforced daily risk status (capital, streak, -20% cap, lock)."""
    auth_token, broker, api_key, err, code = _resolve_session_auth()
    if err:
        return jsonify(err), code

    from services.scalping_risk_guard import sync_and_evaluate_risk

    state = sync_and_evaluate_risk(
        mode=_current_mode(),
        api_key=api_key,
        auth_token=auth_token,
        broker=broker,
        auto_exit_on_daily_breach=True,
    )
    return jsonify({"status": "success", "data": state})


# ── Daily Journal ─────────────────────────────────────────────────────────────
# One auto-saved row per IST trade date (net-P&L stats snapshot + notes).

_JOURNAL_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_JOURNAL_MAX_NOTES = 8000
_JOURNAL_MAX_SNAPSHOT_JSON = 20000


@scalping_bp.route("/scalping/api/journal", methods=["GET"])
@check_session_validity
def journal_list():
    """Return recent journal days (auto-saved snapshots + notes), newest first."""
    from database.scalping_db import list_journal_days

    raw_days = request.args.get("days", "60")
    try:
        days = int(raw_days)
    except ValueError:
        days = 60
    days = max(1, min(days, 120))
    return jsonify(
        {"status": "success", "data": list_journal_days(mode=_current_mode(), limit=days)}
    )


@scalping_bp.route("/scalping/api/journal", methods=["POST"])
@check_session_validity
def journal_save():
    """Create or update one journal day (notes and/or the stats snapshot).

    The client auto-saves today's snapshot alongside its notes; a past day is
    only ever re-saved with notes, and the stored snapshot is preserved.
    """
    from database.scalping_db import upsert_journal_day

    data = request.get_json(silent=True) or {}
    trade_date = str(data.get("date") or "").strip()
    if not _JOURNAL_DATE_RE.match(trade_date):
        return jsonify({"status": "error", "message": "date must be YYYY-MM-DD"}), 400
    if trade_date > datetime.now(IST).strftime("%Y-%m-%d"):
        return jsonify({"status": "error", "message": "date cannot be in the future"}), 400

    notes = data.get("notes")
    if notes is not None and not isinstance(notes, str):
        return jsonify({"status": "error", "message": "notes must be a string"}), 400
    if notes is not None:
        notes = notes[:_JOURNAL_MAX_NOTES]

    snapshot = data.get("snapshot")
    snapshot_json = None
    if snapshot is not None:
        if not isinstance(snapshot, dict):
            return jsonify({"status": "error", "message": "snapshot must be an object"}), 400
        try:
            snapshot_json = json.dumps(snapshot)
        except (TypeError, ValueError):
            return jsonify({"status": "error", "message": "snapshot is not serializable"}), 400
        if len(snapshot_json) > _JOURNAL_MAX_SNAPSHOT_JSON:
            return jsonify({"status": "error", "message": "snapshot is too large"}), 400

    if notes is None and snapshot_json is None:
        return jsonify({"status": "error", "message": "nothing to save"}), 400

    day = upsert_journal_day(
        mode=_current_mode(),
        trade_date=trade_date,
        notes=notes,
        snapshot_json=snapshot_json,
    )
    if day is None:
        return jsonify({"status": "error", "message": "Failed to save journal day"}), 500
    return jsonify({"status": "success", "data": day})


@scalping_bp.post("/scalping/api/review")
@check_session_validity
def scalper_review():
    """Use the authenticated OpenAlgo identity, never a client-supplied account."""
    from services.scalping_review import store

    user, broker = session.get("user"), session.get("broker")
    if not user or not broker or not session.get("logged_in"):
        return jsonify(error="Sign in to your broker"), 401
    if request.headers.get("X-Scalper-Client") != "review-v1" or not request.is_json:
        return jsonify(error="Invalid review request"), 403
    if not request.content_length or request.content_length > 524288:
        return jsonify(error="Invalid review size"), 413
    try:
        result = store(user, broker, request.get_json())
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
        return jsonify(error="Invalid review data"), 400
    except Exception:
        return jsonify(error="Review storage unavailable"), 503
    return jsonify(data=result), 200, {"Cache-Control": "no-store"}

"""
Scalping Risk Monitor — server-side, EVENT-DRIVEN stop-loss / target / trailing-SL.

The /scalping terminal lets a trader attach an SL, a target (TP) and an optional
trailing stop to each leg. These used to be evaluated in the browser, so they
stopped the moment the user left /scalping or closed the tab. This service runs
the engine server-side and is fully event-driven — there is NO polling:

  * Prices arrive as live ticks from the unified WebSocket proxy
    (services/websocket_client.py), and each tick drives one evaluation.
  * The watched-symbol set changes only when an SL is saved/deleted — the
    /scalping SL endpoints call sync(), so the monitor never polls the DB either.
  * Trailing updates and auto-clears are pushed to the browser via a SocketIO
    'scalping_sl_update' event, so the UI is event-driven too (no interval polling).

On breach the monitor fires a freeze-safe, whole-lot risk-reducing exit
(blueprints.scalping._reducing_exit) sized to the CURRENT live position, then
clears the SL only on a confirmed exit.

FD / thread hygiene:
  * One shared WebSocket connection via the websocket_client singleton (subscribe
    LTP mode); re-subscribed automatically on reconnect via the auth callback.
  * Exit placement runs in a short-lived daemon worker so a slow broker call
    never blocks tick processing; the worker removes every scoped_session it
    touches (background threads have no Flask teardown).
  * stop() unsubscribes, disconnects the client and is registered with atexit.

Threading:
  * _on_tick() and _on_auth() run on the websocket client's dispatch thread,
    which also delivers ticks to the sandbox execution engine, the strategy
    tick feed and Flow. Under the gthread worker (and the development server)
    that is a real thread running in parallel with the request threads, the
    sync worker and the exit workers; under eventlet it is a greenlet.
  * self._lock is a real RLock (utils.real_threading), so it excludes for real
    under gthread. No critical section holds it across I/O: the websocket
    subscribe and unsubscribe (which wait up to 12s for the proxy), the SQLite
    writes and the Socket.IO emits all happen after it is released. Held across
    any of those, one slow proxy ack would stall every tick subscriber in the
    process.
"""

from __future__ import annotations

import atexit
import math
import threading
import time

from utils import real_threading as _real_threading
from utils.logging import get_logger

logger = get_logger(__name__)

MIN_TRAIL_PROFIT = 1.0  # legacy constant retained for imports
PERSIST_THROTTLE_SEC = 0.5  # rate-limit step-trail DB writes cleanly
EMIT_THROTTLE_SEC = 0.25  # responsive chart SL updates on step advances
EXIT_RETRY_COOLDOWN_SEC = 3.0  # throttle retries for a leg whose exit keeps failing
SUBSCRIBE_MODE = "LTP"

_RealLock = getattr(_real_threading, "Lock", threading.Lock)
_RealEvent = getattr(_real_threading, "Event", threading.Event)
_RealThread = getattr(_real_threading, "Thread", threading.Thread)


def _off_hub_under_eventlet() -> bool:
    is_patched = getattr(_real_threading, "is_monkey_patched", None)
    on_hub = getattr(_real_threading, "on_hub_thread", None)
    return bool(
        callable(is_patched) and is_patched("thread") and callable(on_hub) and not on_hub()
    )


def _spawn_worker(target, *, args=(), name: str | None = None) -> None:
    """Spawn a daemon worker safely from either the eventlet hub or a real OS thread."""
    def _start_green() -> None:
        threading.Thread(target=target, args=args, name=name, daemon=True).start()

    if _off_hub_under_eventlet():
        submit = getattr(_real_threading, "submit_to_hub", None)
        hub_running = getattr(_real_threading, "hub_worker_running", None)
        if callable(submit) and (not callable(hub_running) or hub_running()):
            try:
                submit(_start_green)
                return
            except Exception as exc:
                logger.debug("submit_to_hub worker spawn fallback (%s): %s", name, exc)
        _RealThread(target=target, args=args, name=name, daemon=True).start()
        return

    _start_green()


def _emit_socketio(event: str, payload: dict) -> None:
    """Emit a Socket.IO event without touching eventlet locks from a real OS thread."""
    def _send() -> None:
        from extensions import socketio

        socketio.emit(event, payload)

    if _off_hub_under_eventlet():
        submit = getattr(_real_threading, "submit_to_hub", None)
        hub_running = getattr(_real_threading, "hub_worker_running", None)
        if callable(submit) and (not callable(hub_running) or hub_running()):
            submit(_send)
            return
    _send()


def _slkey(symbol: str, exchange: str, product: str) -> str:
    return f"{exchange}:{symbol}:{product}"


def _symkey(symbol: str, exchange: str) -> str:
    return f"{exchange}:{symbol}"


def _idxkey(
    symbol: str, exchange: str, leg_symbol: str, leg_exchange: str, leg_product: str
) -> str:
    return f"{exchange}:{symbol}|{leg_exchange}:{leg_symbol}:{leg_product}"


def _client_usable(ws) -> bool:
    """Whether a websocket client can still deliver ticks, now or after it reconnects.

    ``alive`` (running, loop thread up) rather than ``connected``: a client
    between reconnects is still the one to use, and one whose loop has ended
    never comes back, so it must be fetched again (get_websocket_client
    replaces it). A client without ``alive`` falls back to ``connected``.
    """
    if ws is None:
        return False
    alive = getattr(ws, "alive", None)
    if alive is None:
        return bool(getattr(ws, "connected", False))
    return bool(alive)


def _has_callback(ws, event_type: str, callback) -> bool:
    """Whether ``callback`` is already registered on ``ws`` for ``event_type``."""
    return callback in (getattr(ws, "callbacks", None) or {}).get(event_type, ())


def evaluate_trail(state: dict, ltp: float) -> dict:
    """True step-trail evaluation (mirrors the browser's evaluateTrail).

    Option 1 Step Trail:
      - Long (BUY): anchor starts at max(entry, ltp_when_set). Every time price
        advances by +trailing_step above anchor, both current_sl and anchor step
        up by +trailing_step, keeping your risk cushion intact.
      - Short (SELL): anchor starts at min(entry, ltp_when_set). Every time price
        drops by trailing_step below anchor, both current_sl and anchor step down
        by trailing_step.
    """
    side = (state.get("side") or "BUY").upper()
    entry = float(state.get("entry_price") or 0.0)
    trailing = bool(state.get("trailing_enabled"))
    step = float(state.get("trailing_step") or 0.0)
    target = float(state.get("target") or 0.0)
    raw_sl = state.get("current_sl")
    if raw_sl is None:
        raw_sl = state.get("initial_sl")
    current_sl = float(raw_sl) if raw_sl is not None else 0.0
    has_real_sl = 0.0 < current_sl < 1_000_000_000.0

    if side == "SELL":
        prev_low = state.get("lowest_price")
        anchor = float(prev_low) if prev_low is not None and prev_low > 0 else entry
        if entry > 0 and anchor > entry:
            anchor = entry
        lowest = anchor
        if has_real_sl and ltp >= current_sl:  # short: stop ABOVE price
            return {
                "highest_price": state.get("highest_price"),
                "lowest_price": lowest,
                "current_sl": current_sl,
                "breached": True,
                "reason": "sl",
            }
        if target > 0 and ltp <= target:  # short: target BELOW price
            return {
                "highest_price": state.get("highest_price"),
                "lowest_price": lowest,
                "current_sl": current_sl,
                "breached": True,
                "reason": "target",
            }
        if trailing and step > 0 and has_real_sl and anchor > 0 and (anchor - ltp) >= step - 1e-9:
            steps = math.floor((anchor - ltp + 1e-9) / step)
            if steps >= 1:
                current_sl = round(max(0.05, current_sl - steps * step), 4)
                lowest = round(anchor - steps * step, 4)
        return {
            "highest_price": state.get("highest_price"),
            "lowest_price": lowest,
            "current_sl": current_sl,
            "breached": False,
            "reason": None,
        }

    # Long leg (BUY)
    prev_high = state.get("highest_price")
    anchor = float(prev_high) if prev_high is not None and prev_high > 0 else entry
    if entry > 0 and anchor < entry:
        anchor = entry
    highest = anchor
    if has_real_sl and ltp <= current_sl:  # long: stop BELOW price
        return {
            "highest_price": highest,
            "lowest_price": state.get("lowest_price"),
            "current_sl": current_sl,
            "breached": True,
            "reason": "sl",
        }
    if target > 0 and ltp >= target:  # long: target ABOVE price
        return {
            "highest_price": highest,
            "lowest_price": state.get("lowest_price"),
            "current_sl": current_sl,
            "breached": True,
            "reason": "target",
        }
    if trailing and step > 0 and has_real_sl and anchor > 0 and (ltp - anchor) >= step - 1e-9:
        steps = math.floor((ltp - anchor + 1e-9) / step)
        if steps >= 1:
            current_sl = round(current_sl + steps * step, 4)
            highest = round(anchor + steps * step, 4)
    return {
        "highest_price": highest,
        "lowest_price": state.get("lowest_price"),
        "current_sl": current_sl,
        "breached": False,
        "reason": None,
    }


class ScalpingRiskMonitor:
    """Singleton event-driven monitor for scalping SL / target / trailing stops."""

    _instance: ScalpingRiskMonitor | None = None
    _singleton_lock = _RealLock()

    def __new__(cls) -> ScalpingRiskMonitor:
        with cls._singleton_lock:
            if cls._instance is None:
                cls._instance = super().__new__(cls)
                cls._instance._init_once()
            return cls._instance

    def _init_once(self) -> None:
        # Real, not green: _on_tick() and _on_auth() run on the websocket
        # client's dispatch thread (a real thread under gthread and the dev
        # server), while sync(), _clear_state() and the exit workers take this
        # from their own threads. Held for in-memory bookkeeping only; see the
        # Threading note at the top of this module and utils/real_threading.
        self._lock = _real_threading.RLock()
        self._states: dict[str, dict] = {}  # slkey -> state (in-memory source of truth)
        self._index_triggers: dict[str, dict] = {}  # idxkey -> active spot SL/TP trigger
        self._index_entries: dict[str, dict] = {}  # entry_id -> active spot auto-entry
        self._subscribed: set[str] = set()  # symkey currently subscribed on the feed
        self._ws = None
        self._callbacks_registered = False
        self._exit_inflight: set[str] = set()
        self._index_exit_inflight: set[str] = set()
        self._entry_inflight: set[str] = set()
        self._last_exit_attempt: dict[str, float] = {}
        self._last_index_exit_attempt: dict[str, float] = {}
        self._last_entry_attempt: dict[str, float] = {}
        self._last_persist: dict[str, float] = {}
        self._last_emit: dict[str, float] = {}
        # A stop cleared while sync() was reading the database must not be
        # brought back by the rows it read. Each clear bumps _clear_gen and,
        # while a sync is in flight, records the key it cleared; a sync drops
        # every row cleared after it started. Entries are kept only while some
        # sync that predates them is still running, so this stays tiny.
        self._clear_gen = 0
        self._cleared: dict[str, int] = {}
        self._cleared_index: dict[str, int] = {}
        self._cleared_entries: dict[str, int] = {}
        self._sync_token = 0
        self._syncs_in_flight: dict[int, int] = {}
        # Background sync coalescing — sync() does blocking WS subscribe calls (up to
        # ~12s for the proxy ack), so it must NEVER run on a request thread.
        # request_sync() schedules it on a single daemon worker and coalesces repeats.
        self._sync_lock = _RealLock()
        self._sync_pending = False
        self._sync_running = False
        self._rule_seen_at: dict[str, float] = {}
        self._risk_snap: dict[str, dict] = {}  # mode -> live daily -20% MTM snapshot
        self._risk_kill_inflight: set[str] = set()
        self._last_risk_kill_attempt: dict[str, float] = {}
        self._reconcile_stop = _RealEvent()
        self._reconcile_thread = None
        atexit.register(self.stop)

    # ------------------------------------------------------------------ lifecycle
    def start(self) -> None:
        """Initial reconcile at boot (non-blocking). Idles when nothing is set."""
        self.request_sync()

    def request_sync(self) -> None:
        """Schedule a reconcile on the background worker (NEVER blocks the caller).

        Coalesces bursts: if a sync is already running, just flag that another is
        needed so it re-runs once. Safe to call from request threads or real WS threads.
        """
        with self._sync_lock:
            self._sync_pending = True
            if self._sync_running:
                return
            self._sync_running = True
        try:
            _spawn_worker(self._sync_worker, name="scalping-sync")
        except Exception:
            with self._sync_lock:
                self._sync_running = False
            raise

    def _sync_worker(self) -> None:
        try:
            while True:
                with self._sync_lock:
                    if not self._sync_pending:
                        self._sync_running = False
                        return
                    self._sync_pending = False
                try:
                    self.sync()
                except Exception as e:
                    logger.exception("Scalping risk monitor sync error: %s", e)
        finally:
            with self._sync_lock:
                self._sync_running = False

    def stop(self) -> None:
        """Tear down the feed subscription/connection (FD hygiene)."""
        self._reconcile_stop.set()
        ws = self._ws
        if ws is not None:
            try:
                ws.unsubscribe_all()
            except Exception:
                pass
            try:
                ws.disconnect()
            except Exception:
                pass
        with self._lock:
            self._ws = None
            self._subscribed.clear()
            self._callbacks_registered = False

    def is_running(self) -> bool:
        return self._ws is not None and getattr(self._ws, "connected", False)

    def protected_count(self) -> int:
        """How many positions a stop or target is watching now."""
        with self._lock:
            return len(self._states) + len(self._index_triggers)

    # ------------------------------------------------------------------ sync (event)
    def sync(self) -> None:
        """Reconcile watched symbols with the active SL states.

        Called at startup and by the SL save/delete endpoints — never on a timer.
        Rebuilds the in-memory state from the DB and subscribes/unsubscribes the
        feed to exactly the set of symbols that have an active SL.
        """
        from database.scalping_db import get_active_sl_states

        with self._lock:
            self._sync_token += 1
            token = self._sync_token
            self._syncs_in_flight[token] = self._clear_gen
        try:
            self._sync_from(get_active_sl_states, token)
        finally:
            with self._lock:
                self._syncs_in_flight.pop(token, None)
                if self._syncs_in_flight:
                    oldest = min(self._syncs_in_flight.values())
                    self._cleared = {k: g for k, g in self._cleared.items() if g > oldest}
                    self._cleared_index = {
                        k: g for k, g in self._cleared_index.items() if g > oldest
                    }
                    self._cleared_entries = {
                        k: g for k, g in self._cleared_entries.items() if g > oldest
                    }
                else:
                    self._cleared.clear()
                    self._cleared_index.clear()
                    self._cleared_entries.clear()

    def _sync_from(self, get_active_sl_states, token: int) -> None:
        """The body of sync(), registered as in flight under ``token``."""
        from database.scalping_db import get_active_index_entries, get_active_index_triggers

        cur_mode = self._mode()
        try:
            # Only watch SLs/triggers/entries for the CURRENT trading mode so sandbox
            # triggers never drive live orders (and vice-versa).
            rows = get_active_sl_states(mode=cur_mode)
            idx_rows = get_active_index_triggers(mode=cur_mode)
            entry_rows = get_active_index_entries(mode=cur_mode)
        finally:
            self._remove_session("database.scalping_db")
            self._remove_session("database.settings_db")

        # Update in-memory state + compute the subscription diff under the lock; the
        # actual subscribe/unsubscribe (blocking WS calls) happen OUTSIDE the lock so
        # they never block tick processing (_on_tick).
        with self._lock:
            # Rows cleared by an exit after this sync started are stale: the
            # read may have happened before the delete. Reinstalling one would
            # breach again on the next tick with no cooldown left, and a
            # positionbook that does not yet show the first exit would send a
            # second, full-size one.
            started_at = self._syncs_in_flight.get(token, self._clear_gen)
            cleared = {k for k, g in self._cleared.items() if g > started_at}
            rows = [
                r for r in rows if _slkey(r["symbol"], r["exchange"], r["product"]) not in cleared
            ]
            now_mono = time.monotonic()
            prev_states = self._states
            new_states: dict[str, dict] = {}
            for r in rows:
                k = _slkey(r["symbol"], r["exchange"], r["product"])
                d = dict(r)
                prev = prev_states.get(k)
                # Preserve newer in-memory trailing step advances during persist throttle window.
                if prev is not None and (now_mono - self._last_persist.get(k, 0.0)) < PERSIST_THROTTLE_SEC + 0.5:
                    side_up = (d.get("side") or "BUY").upper()
                    prev_sl = float(prev.get("current_sl") or 0.0)
                    db_sl = float(d.get("current_sl") or 0.0)
                    if (side_up == "BUY" and prev_sl > db_sl) or (
                        side_up == "SELL" and 0 < prev_sl < db_sl
                    ):
                        d["current_sl"] = prev.get("current_sl")
                        d["highest_price"] = prev.get("highest_price")
                        d["lowest_price"] = prev.get("lowest_price")
                new_states[k] = d
            self._states = new_states
            cleared_idx = {k for k, g in self._cleared_index.items() if g > started_at}
            idx_rows = [
                r
                for r in idx_rows
                if _idxkey(
                    r["symbol"],
                    r["exchange"],
                    r["leg_symbol"],
                    r["leg_exchange"],
                    r["leg_product"],
                )
                not in cleared_idx
            ]
            self._index_triggers = {
                _idxkey(
                    r["symbol"],
                    r["exchange"],
                    r["leg_symbol"],
                    r["leg_exchange"],
                    r["leg_product"],
                ): dict(r)
                for r in idx_rows
            }
            cleared_ent = {k for k, g in self._cleared_entries.items() if g > started_at}
            entry_rows = [r for r in entry_rows if r["entry_id"] not in cleared_ent]
            self._index_entries = {r["entry_id"]: dict(r) for r in entry_rows}
            now_mono = time.monotonic()
            for k in self._states:
                self._rule_seen_at.setdefault(f"sl:{k}", now_mono)
            for k in self._index_triggers:
                self._rule_seen_at.setdefault(f"idx:{k}", now_mono)
            snap = self._risk_snap.get(cur_mode) if cur_mode else None
            snap_syms = (
                {
                    _symkey(leg["symbol"], leg["exchange"])
                    for leg in snap.get("legs", {}).values()
                }
                if snap and snap.get("opening_capital", 0) > 0 and not snap.get("is_locked")
                else set()
            )
            wanted_syms = (
                {_symkey(r["symbol"], r["exchange"]) for r in rows}
                | {_symkey(r["symbol"], r["exchange"]) for r in self._index_triggers.values()}
                | {_symkey(r["symbol"], r["exchange"]) for r in self._index_entries.values()}
                | snap_syms
            )
            to_remove = self._subscribed - wanted_syms
            has_exit_rules = bool(self._states or self._index_triggers)

        # NOTE: Do NOT call _trigger_risk_resync() (get_positionbook/get_funds/get_tradebook)
        # from _sync_from() at boot. Under eventlet + gunicorn, running broker/sandbox books
        # from the startup sync worker triggers "greenlet.error: Cannot switch to a different
        # thread" and stalls HTTP request workers (see _ensure_reconciler below).
        # _risk_snap is hydrated on /scalping/api/risk_guard and on every order/exit/entry sync.

        if has_exit_rules:
            self._ensure_reconciler()

        if not wanted_syms:
            if to_remove:
                self._unsubscribe(to_remove)
            return

        if not self._ensure_ws():
            # Not logged in / proxy unavailable yet — retried on the next sync.
            return

        with self._lock:
            to_add = wanted_syms - self._subscribed
            to_remove = self._subscribed - wanted_syms
        if to_add:
            self._subscribe(to_add)
        if to_remove:
            self._unsubscribe(to_remove)

    # ------------------------------------------------------------------ ws plumbing
    def _ensure_ws(self) -> bool:
        if _client_usable(self._ws):
            return True
        api_key = self._resolve_api_key()
        if not api_key:
            return False
        try:
            from services.websocket_client import get_websocket_client

            ws = get_websocket_client(api_key)
        except Exception as e:
            logger.debug("Scalping risk monitor: feed not available yet: %s", e)
            return False
        with self._lock:
            if ws is not self._ws:
                # A replacement client holds none of our subscriptions, so none
                # may be skipped as already made. At worst one is made twice.
                self._subscribed.clear()
            self._ws = ws
        # Checked on the client itself, not remembered here: the shared client
        # is replaced when it stops for good, and the replacement may or may
        # not already carry these (it adopts the old client's callbacks).
        if not _has_callback(ws, "market_data", self._on_tick):
            ws.register_callback("market_data", self._on_tick)
        if not _has_callback(ws, "auth", self._on_auth):
            # Re-subscribe after a (re)connect — the client re-auths but does not
            # restore subscriptions itself.
            ws.register_callback("auth", self._on_auth)
        self._callbacks_registered = True
        return True

    def _subscribe(self, symkeys: set[str]) -> None:
        if not symkeys or self._ws is None:
            return
        symbols = [{"exchange": k.split(":", 1)[0], "symbol": k.split(":", 1)[1]} for k in symkeys]
        try:
            self._ws.subscribe(symbols, mode=SUBSCRIBE_MODE)  # blocking (off-lock)
            with self._lock:
                self._subscribed |= symkeys
        except Exception as e:
            logger.warning("Scalping risk monitor subscribe failed: %s", e)

    def _unsubscribe(self, symkeys: set[str]) -> None:
        if not symkeys or self._ws is None:
            return
        symbols = [{"exchange": k.split(":", 1)[0], "symbol": k.split(":", 1)[1]} for k in symkeys]
        try:
            self._ws.unsubscribe(symbols, mode=SUBSCRIBE_MODE)  # blocking (off-lock)
        except Exception as e:
            logger.debug("Scalping risk monitor unsubscribe failed: %s", e)
        with self._lock:
            self._subscribed -= symkeys

    def _on_auth(self, data: dict) -> None:
        if data.get("status") != "success":
            return
        # Never block the WS dispatch thread with a 12s synchronous subscribe:
        # clear our subscription set so the background scalping-sync thread
        # cleanly re-subscribes all active SLs, triggers, entries, AND _risk_snap legs.
        with self._lock:
            self._subscribed.clear()
        self.request_sync()

    # ------------------------------------------------------------------ tick handler
    def _on_tick(self, data: dict) -> None:
        try:
            symbol = data.get("symbol")
            exchange = data.get("exchange")
            inner = data.get("data") or {}
            ltp = inner.get("ltp")
            if ltp is None:
                ltp = inner.get("last_price")
            if symbol is None or exchange is None or ltp is None:
                return
            ltp = float(ltp)
            if ltp <= 0:
                return
        except (TypeError, ValueError):
            return

        # The mode is read before the lock: it may touch the settings database,
        # and nothing that can wait belongs inside the lock (see the module note).
        current_mode = self._mode()
        exits: list[tuple[str, dict, str | None]] = []
        persists: list[tuple[str, dict]] = []
        idx_exits: list[tuple[str, dict, str]] = []
        entry_fires: list[tuple[str, dict]] = []
        with self._lock:
            # A symbol can carry both an MIS and an NRML leg.
            matches = [
                (k, s)
                for k, s in self._states.items()
                if s.get("symbol") == symbol and s.get("exchange") == exchange
            ]
            for key, state in matches:
                # Skip SLs whose mode no longer matches (user flipped mode without
                # a resync) — never act on a sandbox SL while live, or vice-versa.
                # If mode is unknown (current_mode None), don't skip; the exit
                # worker's live-position check is the backstop.
                if current_mode and state.get("mode") and state.get("mode") != current_mode:
                    continue
                has_sl = state.get("current_sl") is not None or state.get("initial_sl") is not None
                has_target = (state.get("target") or 0) > 0
                if not has_sl and not has_target:
                    continue
                result = evaluate_trail(state, ltp)
                if result["breached"]:
                    exits.append((key, state, result["reason"]))
                    continue
                moved = (
                    result["current_sl"] != state.get("current_sl")
                    or result["highest_price"] != state.get("highest_price")
                    or result["lowest_price"] != state.get("lowest_price")
                )
                if moved:
                    state["current_sl"] = result["current_sl"]
                    state["highest_price"] = result["highest_price"]
                    state["lowest_price"] = result["lowest_price"]
                    # A copy: the write and the emit happen after the release,
                    # and must carry the values this tick produced.
                    persists.append((key, dict(state)))

            for ikey, trig in self._index_triggers.items():
                if trig.get("symbol") != symbol or trig.get("exchange") != exchange:
                    continue
                if current_mode and trig.get("mode") and trig.get("mode") != current_mode:
                    continue
                high_t = trig.get("high_target") or 0.0
                low_s = trig.get("low_stop") or 0.0
                if high_t > 0 and ltp >= high_t:
                    idx_exits.append((ikey, trig, "index_high"))
                elif low_s > 0 and ltp <= low_s:
                    idx_exits.append((ikey, trig, "index_low"))

            for eid, ent in self._index_entries.items():
                if ent.get("symbol") != symbol or ent.get("exchange") != exchange:
                    continue
                if current_mode and ent.get("mode") and ent.get("mode") != current_mode:
                    continue
                tprice = ent.get("trigger_price") or 0.0
                if tprice <= 0:
                    continue
                tdir = (ent.get("trigger_dir") or "above").lower()
                hit = (ltp >= tprice) if tdir == "above" else (ltp <= tprice)
                if hit:
                    entry_fires.append((eid, ent))

            daily_kill_mode: str | None = None
            daily_kill_pnl = 0.0
            if current_mode and current_mode in self._risk_snap:
                rsnap = self._risk_snap[current_mode]
                legs = rsnap.get("legs") or {}
                if (
                    legs
                    and rsnap.get("opening_capital", 0.0) > 0
                    and not rsnap.get("is_locked")
                ):
                    touched_leg = False
                    for leg in legs.values():
                        if leg.get("symbol") == symbol and leg.get("exchange") == exchange:
                            leg["ltp"] = ltp
                            touched_leg = True
                    if touched_leg:
                        live_pnl = float(rsnap.get("fixed_cash_pnl") or 0.0) + sum(
                            lg["net_qty"] * float((lg.get("ltp") or 0.0) or (lg.get("avg_price") or 0.0))
                            for lg in legs.values()
                        )
                        max_pct = float(rsnap.get("max_daily_loss_pct") or 20.0)
                        cap = float(rsnap.get("opening_capital") or 0.0)
                        if live_pnl <= -(max_pct / 100.0) * cap:
                            daily_kill_mode = current_mode
                            daily_kill_pnl = live_pnl
        # The decisions were made under the lock; the work they call for (an
        # exit thread, a SQLite write, a Socket.IO emit) is done after it.
        for key, state, reason in exits:
            self._dispatch_exit(key, state, reason, ltp)
        for key, snapshot in persists:
            self._maybe_persist(key, snapshot)
        for ikey, trig, reason in idx_exits:
            self._dispatch_index_exit(ikey, trig, reason, ltp)
        for eid, ent in entry_fires:
            self._dispatch_entry_trigger(eid, ent, ltp)
        if daily_kill_mode is not None:
            self._dispatch_daily_risk_kill(daily_kill_mode, daily_kill_pnl)

    def _maybe_persist(self, key: str, state: dict) -> None:
        # Always push the updated SL line to connected UIs immediately (debounced
        # cleanly in _emit_update) and persist step advances to SQLite without
        # holding _lock across DB I/O.
        self._emit_update(key, state, throttled=True)
        now = time.monotonic()
        with self._lock:
            if now - self._last_persist.get(key, 0.0) < PERSIST_THROTTLE_SEC:
                return
            self._last_persist[key] = now
        try:
            from database.scalping_db import upsert_sl_state

            upsert_sl_state(
                {
                    "symbol": state["symbol"],
                    "exchange": state["exchange"],
                    "product": state["product"],
                    "mode": state.get("mode"),
                    "current_sl": state["current_sl"],
                    "highest_price": state.get("highest_price"),
                    "lowest_price": state.get("lowest_price"),
                },
                update_only=True,
            )
        except Exception as e:
            logger.debug("Trailing persist failed for %s: %s", key, e)
        finally:
            self._remove_session("database.scalping_db")

    # ------------------------------------------------------------------ exit
    def _dispatch_exit(self, key: str, state: dict, reason: str | None, ltp: float) -> None:
        now = time.monotonic()
        # The in-flight check and its marker are one decision, made under the
        # lock: exit workers clear the marker from their own threads.
        with self._lock:
            if self._states.get(key) is not state:
                # Cleared (or replaced by a sync) since the tick decided: an
                # exit already completed for it, or the next tick re-decides.
                return
            if key in self._exit_inflight:
                return
            if now - self._last_exit_attempt.get(key, 0.0) < EXIT_RETRY_COOLDOWN_SEC:
                return
            self._last_exit_attempt[key] = now
            self._exit_inflight.add(key)
            snapshot = dict(state)
        _spawn_worker(
            self._exit_worker,
            args=(key, snapshot, reason, ltp),
            name=f"scalping-exit-{snapshot.get('symbol')}",
        )

    def _exit_worker(self, key: str, state: dict, reason: str | None, ltp: float) -> None:
        symbol = state["symbol"]
        exchange = state["exchange"]
        product = state["product"]
        try:
            # Guard the detection->exit race: only act if the GLOBAL mode still matches
            # this SL's mode. Exit routing (place_order/positionbook) follows the live
            # get_analyze_mode(); if the user toggled analyze/live since detection, this
            # SL now belongs to the other mode — skip (don't clear) so we never act on,
            # or wrongly clear, the wrong mode's position. It'll be re-evaluated on a
            # tick once the mode matches again.
            sl_mode = state.get("mode")
            cur_mode = self._mode()
            if sl_mode and cur_mode is not None and sl_mode != cur_mode:
                logger.info(
                    "Scalping auto-exit for %s skipped — mode changed (SL=%s, current=%s)",
                    symbol,
                    sl_mode,
                    cur_mode,
                )
                return
            auth = self._resolve_auth()
            if auth is None:
                logger.error(
                    "Scalping auto-exit for %s: no auth (not logged in) — will retry", symbol
                )
                return
            exit_api_key, auth_token, broker = auth
            mode = state.get("mode")
            eff_mode = mode or cur_mode or "analyze"
            from blueprints.scalping import (
                _EXIT_DEDUPE_SEC,
                _exit_locks_guard,
                _get_exit_leg_lock,
                _recent_full_exits,
                _reducing_exit,
            )

            leg_lock = _get_exit_leg_lock(eff_mode, symbol, exchange, product)
            leg_key = (eff_mode, exchange.upper(), symbol, product.upper())
            with leg_lock:
                with _exit_locks_guard:
                    last_full = _recent_full_exits.get(leg_key)
                if last_full is not None and (time.monotonic() - last_full) < _EXIT_DEDUPE_SEC:
                    self._clear_state(key, symbol, exchange, product, mode)
                    self._clear_index_triggers_for_leg(symbol, exchange, product, mode)
                    return

                net_qty = self._live_net_qty(
                    symbol, exchange, product, exit_api_key, auth_token, broker
                )
                if net_qty is None:
                    logger.warning(
                        "Scalping auto-exit for %s deferred — positionbook unavailable", symbol
                    )
                    return
                if net_qty == 0:
                    self._clear_state(key, symbol, exchange, product, mode)
                    self._clear_index_triggers_for_leg(symbol, exchange, product, mode)
                    logger.info("Scalping SL for %s already flat — cleared", symbol)
                    return

                action = "SELL" if net_qty > 0 else "BUY"
                qty = abs(net_qty)
                ok, resp, _code = _reducing_exit(
                    symbol, exchange, product, action, qty, auth_token, broker, exit_api_key
                )
                if ok:
                    with _exit_locks_guard:
                        _recent_full_exits[leg_key] = time.monotonic()
                    self._clear_state(key, symbol, exchange, product, mode)
                    self._clear_index_triggers_for_leg(symbol, exchange, product, mode)
                    self._trigger_risk_resync(eff_mode, exit_api_key, auth_token, broker)
                    logger.info(
                        "Scalping auto-exit (%s) %s %s %d @~%.2f",
                        reason or "sl",
                        action,
                        symbol,
                        qty,
                        ltp,
                    )
                else:
                    msg = resp.get("message") if isinstance(resp, dict) else resp
                    logger.error(
                        "Scalping auto-exit FAILED for %s — still OPEN, will retry: %s",
                        symbol,
                        msg,
                    )
        except Exception as e:
            logger.exception("Scalping auto-exit error for %s: %s", symbol, e)
        finally:
            with self._lock:
                self._exit_inflight.discard(key)
            self._remove_sessions()

    def _clear_state(
        self, key: str, symbol: str, exchange: str, product: str, mode: str | None = None
    ) -> None:
        from database.scalping_db import delete_sl_state

        try:
            delete_sl_state(symbol, exchange, product, mode=mode)
        finally:
            self._remove_session("database.scalping_db")
        symkey = _symkey(symbol, exchange)
        with self._lock:
            self._states.pop(key, None)
            self._last_persist.pop(key, None)
            self._last_exit_attempt.pop(key, None)
            self._last_emit.pop(key, None)
            # A sync reading the database right now may have read this row
            # before the delete above; tell it not to bring the stop back.
            self._clear_gen += 1
            if self._syncs_in_flight:
                self._cleared[key] = self._clear_gen
            # Drop the feed subscription if no other leg needs this symbol.
            # Decided here, done after the release: the unsubscribe waits for
            # the proxy's ack, and ticks for every symbol wait on this lock.
            need_unsub = not self._symbol_wanted_locked(symkey)
        if need_unsub:
            self._unsubscribe({symkey})
            # A stop saved for the same symbol while the unsubscribe was in
            # flight saw it still subscribed and did not subscribe again.
            with self._lock:
                wanted_again = symkey not in self._subscribed and self._symbol_wanted_locked(symkey)
            if wanted_again:
                self._subscribe({symkey})
        self._emit_update(key, None, cleared=True, symbol=symbol, exchange=exchange, product=product)

    def _symbol_wanted_locked(self, symkey: str) -> bool:
        """Whether any active leg SL, index exit, spot entry, or risk leg still watches `symkey` (hold _lock)."""
        if (
            any(_symkey(s["symbol"], s["exchange"]) == symkey for s in self._states.values())
            or any(
                _symkey(t["symbol"], t["exchange"]) == symkey
                for t in self._index_triggers.values()
            )
            or any(
                _symkey(e["symbol"], e["exchange"]) == symkey
                for e in self._index_entries.values()
            )
        ):
            return True
        for rsnap in self._risk_snap.values():
            if rsnap.get("opening_capital", 0) > 0 and not rsnap.get("is_locked"):
                if any(
                    _symkey(lg["symbol"], lg["exchange"]) == symkey
                    for lg in (rsnap.get("legs") or {}).values()
                ):
                    return True
        return False

    # ------------------------------------------------------------------ daily risk guard
    def update_daily_risk_snapshot(
        self,
        mode: str,
        opening_capital: float,
        max_daily_loss_pct: float,
        fixed_cash_pnl: float,
        open_legs: list[dict],
        is_locked: bool,
    ) -> None:
        """Install fresh daily MTM snapshot so _on_tick checks -20% on every option tick."""
        legs_map: dict[str, dict] = {}
        new_syms: set[str] = set()
        with self._lock:
            prev_legs = (self._risk_snap.get(mode) or {}).get("legs") or {}
            for leg in open_legs:
                k = _slkey(leg["symbol"], leg["exchange"], leg["product"])
                prev = prev_legs.get(k) or {}
                ltp_val = float(leg.get("ltp") or 0.0)
                if ltp_val <= 0:
                    ltp_val = float(prev.get("ltp") or 0.0)
                legs_map[k] = {
                    "symbol": leg["symbol"],
                    "exchange": leg["exchange"],
                    "product": leg["product"],
                    "net_qty": int(leg["net_qty"]),
                    "avg_price": float(leg.get("avg_price") or 0.0),
                    "ltp": ltp_val,
                }
                sk = _symkey(leg["symbol"], leg["exchange"])
                if sk not in self._subscribed:
                    new_syms.add(sk)
            self._risk_snap[mode] = {
                "opening_capital": float(opening_capital or 0.0),
                "max_daily_loss_pct": float(max_daily_loss_pct or 20.0),
                "fixed_cash_pnl": float(fixed_cash_pnl or 0.0),
                "legs": legs_map,
                "is_locked": bool(is_locked),
            }
        if new_syms and opening_capital > 0 and not is_locked:
            self.request_sync()

    def _trigger_risk_resync(
        self, mode: str | None, api_key: str, auth_token=None, broker=None
    ) -> None:
        if not mode:
            return

        def _job():
            try:
                from services.scalping_risk_guard import sync_and_evaluate_risk

                sync_and_evaluate_risk(mode=mode, api_key=api_key, auth_token=auth_token, broker=broker)
            except Exception as e:
                logger.debug("Post-fill risk resync skipped: %s", e)
            finally:
                self._remove_sessions()

        _spawn_worker(_job, name="scalping-risk-sync")

    def _dispatch_daily_risk_kill(self, mode: str, live_pnl: float) -> None:
        now = time.monotonic()
        with self._lock:
            if mode in self._risk_kill_inflight:
                return
            if now - self._last_risk_kill_attempt.get(mode, 0.0) < EXIT_RETRY_COOLDOWN_SEC:
                return
            self._last_risk_kill_attempt[mode] = now
            self._risk_kill_inflight.add(mode)
        _spawn_worker(
            self._daily_risk_kill_worker,
            args=(mode, live_pnl),
            name=f"scalping-risk-kill-{mode}",
        )

    def _daily_risk_kill_worker(self, mode: str, live_pnl: float) -> None:
        try:
            cur_mode = self._mode()
            if cur_mode is not None and cur_mode != mode:
                return
            auth = self._resolve_auth()
            if auth is None:
                return
            api_key, auth_token, broker = auth
            from services.scalping_risk_guard import sync_and_evaluate_risk

            sync_and_evaluate_risk(
                mode=mode,
                api_key=api_key,
                auth_token=auth_token,
                broker=broker,
                auto_exit_on_daily_breach=True,
            )
            logger.warning("Daily -20%% risk limit check fired on tick (live_pnl=%.2f)", live_pnl)
        except Exception as e:
            logger.exception("Daily risk kill worker error: %s", e)
        finally:
            with self._lock:
                self._risk_kill_inflight.discard(mode)
            self._remove_sessions()

    # ------------------------------------------------------------------ index trigger exit
    def _dispatch_index_exit(self, idxkey: str, trig: dict, reason: str, ltp: float) -> None:
        now = time.monotonic()
        with self._lock:
            if self._index_triggers.get(idxkey) is not trig:
                return
            if idxkey in self._index_exit_inflight:
                return
            if now - self._last_index_exit_attempt.get(idxkey, 0.0) < EXIT_RETRY_COOLDOWN_SEC:
                return
            self._last_index_exit_attempt[idxkey] = now
            self._index_exit_inflight.add(idxkey)
            snapshot = dict(trig)
        _spawn_worker(
            self._index_exit_worker,
            args=(idxkey, snapshot, reason, ltp),
            name=f"scalping-idx-exit-{snapshot.get('leg_symbol')}",
        )

    def _index_exit_worker(self, idxkey: str, trig: dict, reason: str, ltp: float) -> None:
        symbol = trig["symbol"]
        exchange = trig["exchange"]
        leg_symbol = trig["leg_symbol"]
        leg_exchange = trig["leg_exchange"]
        leg_product = trig["leg_product"]
        trig_mode = trig.get("mode")
        try:
            cur_mode = self._mode()
            if trig_mode and cur_mode is not None and trig_mode != cur_mode:
                logger.info(
                    "Scalping index trigger for %s skipped — mode changed (trig=%s, current=%s)",
                    leg_symbol,
                    trig_mode,
                    cur_mode,
                )
                return
            auth = self._resolve_auth()
            if auth is None:
                logger.error(
                    "Scalping index trigger for %s: no auth (not logged in) — will retry",
                    leg_symbol,
                )
                return
            exit_api_key, auth_token, broker = auth
            effective_mode = trig_mode or cur_mode
            eff_mode = effective_mode or "analyze"
            from blueprints.scalping import (
                _EXIT_DEDUPE_SEC,
                _exit_locks_guard,
                _get_exit_leg_lock,
                _recent_full_exits,
                _reducing_exit,
            )

            leg_lock = _get_exit_leg_lock(eff_mode, leg_symbol, leg_exchange, leg_product)
            leg_key = (eff_mode, leg_exchange.upper(), leg_symbol, leg_product.upper())
            sl_key = _slkey(leg_symbol, leg_exchange, leg_product)
            with leg_lock:
                with _exit_locks_guard:
                    last_full = _recent_full_exits.get(leg_key)
                if last_full is not None and (time.monotonic() - last_full) < _EXIT_DEDUPE_SEC:
                    self._clear_state(
                        sl_key, leg_symbol, leg_exchange, leg_product, mode=effective_mode
                    )
                    self._clear_index_trigger(
                        idxkey, trig, mode=effective_mode, reason=reason, ltp=ltp, closed=0
                    )
                    return

                netqty = self._live_net_qty(
                    leg_symbol, leg_exchange, leg_product, exit_api_key, auth_token, broker
                )
                if netqty is None:
                    logger.warning(
                        "Spot trigger for %s deferred — positionbook unavailable", leg_symbol
                    )
                    return
                if netqty == 0:
                    self._clear_state(
                        sl_key, leg_symbol, leg_exchange, leg_product, mode=effective_mode
                    )
                    self._clear_index_trigger(
                        idxkey,
                        trig,
                        mode=effective_mode,
                        reason=reason,
                        ltp=ltp,
                        closed=0,
                    )
                    logger.info("Spot trigger for %s already flat — cleared", leg_symbol)
                    return

                exit_action = "SELL" if netqty > 0 else "BUY"
                ok2, resp2, _ = _reducing_exit(
                    leg_symbol,
                    leg_exchange,
                    leg_product,
                    exit_action,
                    abs(netqty),
                    auth_token,
                    broker,
                    exit_api_key,
                )
                if ok2:
                    with _exit_locks_guard:
                        _recent_full_exits[leg_key] = time.monotonic()
                    self._clear_state(
                        sl_key, leg_symbol, leg_exchange, leg_product, mode=effective_mode
                    )
                    self._clear_index_trigger(
                        idxkey,
                        trig,
                        mode=effective_mode,
                        reason=reason,
                        ltp=ltp,
                        closed=1,
                    )
                    self._trigger_risk_resync(eff_mode, exit_api_key, auth_token, broker)
                    logger.info(
                        "Scalping spot trigger (%s) on %s @~%.2f — exited %s %d",
                        reason,
                        symbol,
                        ltp,
                        leg_symbol,
                        abs(netqty),
                    )
                else:
                    msg = resp2.get("message") if isinstance(resp2, dict) else resp2
                    logger.error(
                        "Scalping spot trigger exit FAILED for %s (%s): %s",
                        leg_symbol,
                        symbol,
                        msg,
                    )
        except Exception as e:
            logger.exception("Scalping index trigger error for %s: %s", leg_symbol, e)
        finally:
            with self._lock:
                self._index_exit_inflight.discard(idxkey)
            self._remove_sessions()

    def _clear_index_trigger(
        self,
        idxkey: str,
        trig: dict,
        mode: str | None = None,
        reason: str | None = None,
        ltp: float | None = None,
        closed: int = 0,
    ) -> None:
        from database.scalping_db import delete_index_trigger

        symbol = trig["symbol"]
        exchange = trig["exchange"]
        leg_symbol = trig["leg_symbol"]
        leg_exchange = trig["leg_exchange"]
        leg_product = trig["leg_product"]
        try:
            delete_index_trigger(
                symbol, exchange, leg_symbol, leg_exchange, leg_product, mode=mode
            )
        finally:
            self._remove_session("database.scalping_db")
        symkey = _symkey(symbol, exchange)
        with self._lock:
            self._index_triggers.pop(idxkey, None)
            self._last_index_exit_attempt.pop(idxkey, None)
            self._clear_gen += 1
            if self._syncs_in_flight:
                self._cleared_index[idxkey] = self._clear_gen
            need_unsub = not self._symbol_wanted_locked(symkey)
        if need_unsub:
            self._unsubscribe({symkey})
            with self._lock:
                wanted_again = symkey not in self._subscribed and self._symbol_wanted_locked(symkey)
            if wanted_again:
                self._subscribe({symkey})
        try:
            _emit_socketio(
                "scalping_index_trigger_update",
                {
                    "symbol": symbol,
                    "exchange": exchange,
                    "leg_symbol": leg_symbol,
                    "leg_exchange": leg_exchange,
                    "leg_product": leg_product,
                    "cleared": True,
                    "reason": reason,
                    "trigger_ltp": ltp,
                    "closed": closed,
                },
            )
        except Exception as e:
            logger.debug("scalping_index_trigger_update emit failed: %s", e)

    def _clear_index_triggers_for_leg(
        self, leg_symbol: str, leg_exchange: str, leg_product: str, mode: str | None
    ) -> None:
        """OCO: when an option leg exits via its own SL/TP, cancel any spot trigger bound to it."""
        ex = leg_exchange.upper()
        pr = leg_product.upper()
        with self._lock:
            matches = [
                (k, dict(t))
                for k, t in self._index_triggers.items()
                if t.get("leg_symbol") == leg_symbol
                and (t.get("leg_exchange") or "").upper() == ex
                and (t.get("leg_product") or "").upper() == pr
            ]
        for ikey, trig in matches:
            self._clear_index_trigger(
                ikey, trig, mode=trig.get("mode") or mode
            )

    # ------------------------------------------------------------------ spot auto-entry
    def _dispatch_entry_trigger(self, entry_id: str, ent: dict, ltp: float) -> None:
        now = time.monotonic()
        with self._lock:
            if self._index_entries.get(entry_id) is not ent:
                return
            if entry_id in self._entry_inflight:
                return
            if now - self._last_entry_attempt.get(entry_id, 0.0) < EXIT_RETRY_COOLDOWN_SEC:
                return
            self._last_entry_attempt[entry_id] = now
            self._entry_inflight.add(entry_id)
            snapshot = dict(ent)
        _spawn_worker(
            self._entry_worker,
            args=(entry_id, snapshot, ltp),
            name=f"scalping-entry-{snapshot.get('symbol')}-{snapshot.get('option_type')}",
        )

    def _entry_worker(self, entry_id: str, ent: dict, ltp: float) -> None:
        symbol = ent["symbol"]
        exchange = ent["exchange"]
        fo_exchange = ent["fo_exchange"]
        expiry = ent["expiry"]
        option_type = ent["option_type"]
        product = ent.get("product") or "NRML"
        lots = int(ent.get("lots") or 1)
        sl_price = ent.get("sl_price")
        tp_price = ent.get("tp_price")
        ent_mode = ent.get("mode")
        try:
            cur_mode = self._mode()
            if ent_mode and cur_mode is not None and ent_mode != cur_mode:
                logger.info(
                    "Spot entry %s skipped — mode changed (entry=%s, current=%s)",
                    entry_id,
                    ent_mode,
                    cur_mode,
                )
                return
            auth = self._resolve_auth()
            if auth is None:
                logger.error("Spot entry %s: no auth (not logged in) — clearing", entry_id)
                self._clear_index_entry(
                    entry_id, ent, mode=ent_mode or cur_mode, executed=False,
                    error="Session not logged in",
                )
                return
            entry_api_key, auth_token, broker = auth
            effective_mode = ent_mode or cur_mode

            from blueprints.scalping import _place_entry_buy, _resolve_atm_option_contract
            from database.scalping_db import (
                delete_index_triggers_for_leg,
                delete_sl_state,
                get_or_create_daily_risk_state,
                mark_first_trade_placed,
                track_symbol,
                upsert_index_trigger,
            )

            risk_state = get_or_create_daily_risk_state(mode=effective_mode or "analyze")
            if risk_state.get("is_locked"):
                reason_msg = risk_state.get("lock_reason") or "Account locked for today"
                logger.warning("Spot entry %s blocked — %s", entry_id, reason_msg)
                self._clear_index_entry(
                    entry_id,
                    ent,
                    mode=effective_mode,
                    executed=False,
                    error=reason_msg,
                )
                return

            contract, err_msg = _resolve_atm_option_contract(
                symbol, fo_exchange, expiry, option_type, ltp
            )
            if not contract:
                logger.error("Spot entry %s ATM resolve failed: %s", entry_id, err_msg)
                self._clear_index_entry(
                    entry_id, ent, mode=effective_mode, executed=False, error=err_msg
                )
                return

            eff_mode = effective_mode or "analyze"
            # Re-verify entry wasn't cancelled/deleted before firing order
            with self._lock:
                if entry_id not in self._index_entries:
                    return
            opt_sym = contract["symbol"]
            qty = lots * contract["lotsize"]
            pre_qty = self._live_net_qty(
                opt_sym, fo_exchange, product, entry_api_key, auth_token, broker
            )
            ok, resp, _ = _place_entry_buy(
                opt_sym, fo_exchange, product, qty, auth_token, broker, entry_api_key
            )
            if not ok:
                msg = resp.get("message") if isinstance(resp, dict) else str(resp)
                logger.error("Spot entry BUY %s failed: %s", opt_sym, msg)
                self._clear_index_entry(
                    entry_id, ent, mode=effective_mode, executed=False, error=msg
                )
                return

            # Wipe any stale leftover option SL only if the contract was previously flat.
            if pre_qty == 0:
                old_sl_key = _slkey(opt_sym, fo_exchange, product)
                delete_sl_state(opt_sym, fo_exchange, product, mode=eff_mode)
                with self._lock:
                    self._states.pop(old_sl_key, None)
                    self._rule_seen_at.pop(f"sl:{old_sl_key}", None)
                if not ((sl_price and sl_price > 0) or (tp_price and tp_price > 0)):
                    delete_index_triggers_for_leg(opt_sym, fo_exchange, product, mode=eff_mode)
                    ikey = _idxkey(symbol, exchange, opt_sym, fo_exchange, product)
                    with self._lock:
                        self._index_triggers.pop(ikey, None)
                        self._rule_seen_at.pop(f"idx:{ikey}", None)

            activated_trig = None
            try:
                track_symbol(opt_sym, fo_exchange, product, mode=eff_mode)
                mark_first_trade_placed(eff_mode)
                self._trigger_risk_resync(eff_mode, entry_api_key, auth_token, broker)

                # Promote pre-drawn Option-A SL/TP into live per-leg Index triggers BEFORE
                # clearing entry so the Spot WS stays continuously subscribed.
                if (sl_price and sl_price > 0) or (tp_price and tp_price > 0):
                    # BUY CE profits above spot (high=TP, low=SL); BUY PE profits below (high=SL, low=TP)
                    if option_type == "CE":
                        high_t = tp_price if tp_price and tp_price > 0 else None
                        low_s = sl_price if sl_price and sl_price > 0 else None
                    else:
                        high_t = sl_price if sl_price and sl_price > 0 else None
                        low_s = tp_price if tp_price and tp_price > 0 else None

                    saved = upsert_index_trigger(
                        {
                            "symbol": symbol,
                            "exchange": exchange,
                            "leg_symbol": opt_sym,
                            "leg_exchange": fo_exchange,
                            "leg_product": product,
                            "leg_side": "BUY",
                            "mode": eff_mode,
                            "high_target": high_t,
                            "low_stop": low_s,
                            "entry_spot_price": float(ltp),
                            "is_active": True,
                        }
                    )
                    if saved is not None:
                        ikey = _idxkey(symbol, exchange, opt_sym, fo_exchange, product)
                        with self._lock:
                            self._index_triggers[ikey] = dict(saved)
                            self._rule_seen_at[f"idx:{ikey}"] = time.monotonic()
                        activated_trig = saved
                        self._ensure_reconciler()
            finally:
                # Always remove triggered entry after _place_entry_buy succeeded so next tick cannot re-fire
                self._clear_index_entry(
                    entry_id,
                    ent,
                    mode=effective_mode,
                    executed=True,
                    trigger_ltp=ltp,
                    leg_symbol=opt_sym,
                    activated_trig=activated_trig,
                )
            logger.info(
                "Spot entry triggered %s @~%.2f -> BUY %s %d (%s)",
                symbol,
                ltp,
                opt_sym,
                qty,
                product,
            )
        except Exception as e:
            logger.exception("Spot entry worker error for %s: %s", entry_id, e)
        finally:
            with self._lock:
                self._entry_inflight.discard(entry_id)
            self._remove_sessions()

    def _clear_index_entry(
        self,
        entry_id: str,
        ent: dict,
        mode: str | None = None,
        executed: bool = False,
        trigger_ltp: float | None = None,
        leg_symbol: str | None = None,
        activated_trig: dict | None = None,
        error: str | None = None,
    ) -> None:
        from database.scalping_db import delete_index_entry

        symbol = ent["symbol"]
        exchange = ent["exchange"]
        try:
            delete_index_entry(entry_id, mode=mode)
        finally:
            self._remove_session("database.scalping_db")
        symkey = _symkey(symbol, exchange)
        with self._lock:
            self._index_entries.pop(entry_id, None)
            self._last_entry_attempt.pop(entry_id, None)
            self._clear_gen += 1
            if self._syncs_in_flight:
                self._cleared_entries[entry_id] = self._clear_gen
            need_unsub = not self._symbol_wanted_locked(symkey)
        if need_unsub:
            self._unsubscribe({symkey})
            with self._lock:
                wanted_again = symkey not in self._subscribed and self._symbol_wanted_locked(symkey)
            if wanted_again:
                self._subscribe({symkey})
        try:
            _emit_socketio(
                "scalping_index_entry_update",
                {
                    "entry_id": entry_id,
                    "symbol": symbol,
                    "exchange": exchange,
                    "option_type": ent.get("option_type"),
                    "cleared": True,
                    "executed": executed,
                    "trigger_ltp": trigger_ltp,
                    "leg_symbol": leg_symbol,
                    "error": error,
                },
            )
            if activated_trig is not None:
                _emit_socketio(
                    "scalping_index_trigger_update",
                    {
                        "symbol": symbol,
                        "exchange": exchange,
                        "leg_symbol": activated_trig.get("leg_symbol"),
                        "leg_exchange": activated_trig.get("leg_exchange"),
                        "leg_product": activated_trig.get("leg_product"),
                        "activated": True,
                        "trigger": activated_trig,
                    },
                )
        except Exception as e:
            logger.debug("scalping_index_entry_update emit failed: %s", e)

    # ------------------------------------------------------------------ external exit reconciler
    def _ensure_reconciler(self) -> None:
        # Disabled under eventlet: polling get_positionbook from this background
        # worker at boot triggered "greenlet.error: Cannot switch to a different
        # thread" and stalled HTTP workers. Manual/app-external exits are cleared
        # cleanly on the next positionbook sync instead.
        return

    def _reconcile_worker(self) -> None:
        from services.positionbook_service import get_positionbook

        while not self._reconcile_stop.wait(15.0):
            with self._lock:
                if not self._states and not self._index_triggers:
                    return
                states_snap = list(self._states.items())
                triggers_snap = list(self._index_triggers.items())
                seen_snap = dict(self._rule_seen_at)
            try:
                cur_mode = self._mode()
                auth = self._resolve_auth()
                if auth is None:
                    continue
                api_key, auth_token, broker = auth
                ok, resp, _code = get_positionbook(
                    api_key=api_key, auth_token=auth_token, broker=broker
                )
                if not ok or not isinstance(resp, dict) or not isinstance(resp.get("data"), list):
                    continue
                posmap: dict[tuple[str, str, str], int] = {}
                for p in resp["data"]:
                    k = (
                        p.get("symbol") or "",
                        (p.get("exchange") or "").upper(),
                        (p.get("product") or "").upper(),
                    )
                    try:
                        posmap[k] = int(float(p.get("quantity") or 0))
                    except (TypeError, ValueError):
                        posmap[k] = 0

                now_mono = time.monotonic()
                for key, state in states_snap:
                    if now_mono - seen_snap.get(f"sl:{key}", now_mono) < 12.0:
                        continue
                    mode = state.get("mode")
                    if mode and cur_mode is not None and mode != cur_mode:
                        continue
                    pk = (state["symbol"], state["exchange"].upper(), state["product"].upper())
                    if posmap.get(pk, 0) == 0:
                        self._clear_state(key, state["symbol"], state["exchange"], state["product"], mode)
                        self._clear_index_triggers_for_leg(
                            state["symbol"], state["exchange"], state["product"], mode
                        )
                        logger.info("External broker close detected for %s — cleared stale SL", state["symbol"])

                for idxkey, trig in triggers_snap:
                    if now_mono - seen_snap.get(f"idx:{idxkey}", now_mono) < 12.0:
                        continue
                    mode = trig.get("mode")
                    if mode and cur_mode is not None and mode != cur_mode:
                        continue
                    pk = (
                        trig["leg_symbol"],
                        trig["leg_exchange"].upper(),
                        trig["leg_product"].upper(),
                    )
                    if posmap.get(pk, 0) == 0:
                        self._clear_index_trigger(
                            idxkey, trig, mode=mode, reason=None, ltp=None, closed=0
                        )
                        logger.info(
                            "External broker close detected for %s — cleared stale Spot SL/TP",
                            trig["leg_symbol"],
                        )
            except Exception as e:
                logger.debug("Scalping external-close reconcile skipped: %s", e)
            finally:
                self._remove_sessions()

    # ------------------------------------------------------------------ emit
    def _emit_update(
        self,
        key: str,
        state: dict | None,
        throttled: bool = False,
        cleared: bool = False,
        symbol: str | None = None,
        exchange: str | None = None,
        product: str | None = None,
    ) -> None:
        if throttled:
            now = time.monotonic()
            with self._lock:
                if now - self._last_emit.get(key, 0.0) < EMIT_THROTTLE_SEC:
                    return
                self._last_emit[key] = now
        try:
            payload = {
                "symbol": symbol or (state or {}).get("symbol"),
                "exchange": exchange or (state or {}).get("exchange"),
                "product": product or (state or {}).get("product"),
                "cleared": cleared,
            }
            if state is not None:
                payload["current_sl"] = state.get("current_sl")
                payload["target"] = state.get("target")
                payload["highest_price"] = state.get("highest_price")
                payload["lowest_price"] = state.get("lowest_price")
            _emit_socketio("scalping_sl_update", payload)
        except Exception as e:
            logger.debug("scalping_sl_update emit failed: %s", e)

    # ------------------------------------------------------------------ helpers
    def reconcile_open_keys(
        self, mode: str | None, open_keys: set[tuple[str, str, str]], grace_sec: float = 4.0
    ) -> None:
        """Clear stale SLs/index triggers when a verified positionbook shows net_qty == 0."""
        now_mono = time.monotonic()
        with self._lock:
            states_snap = list(self._states.items())
            triggers_snap = list(self._index_triggers.items())
            seen_snap = dict(self._rule_seen_at)
        for key, state in states_snap:
            if mode and state.get("mode") and state.get("mode") != mode:
                continue
            if now_mono - seen_snap.get(f"sl:{key}", now_mono) < grace_sec:
                continue
            pk = (state["symbol"], state["exchange"].upper(), state["product"].upper())
            if pk not in open_keys:
                self._clear_state(
                    key, state["symbol"], state["exchange"], state["product"], state.get("mode")
                )
                self._clear_index_triggers_for_leg(
                    state["symbol"], state["exchange"], state["product"], state.get("mode")
                )
        for idxkey, trig in triggers_snap:
            if mode and trig.get("mode") and trig.get("mode") != mode:
                continue
            if now_mono - seen_snap.get(f"idx:{idxkey}", now_mono) < grace_sec:
                continue
            pk = (
                trig["leg_symbol"],
                trig["leg_exchange"].upper(),
                trig["leg_product"].upper(),
            )
            if pk not in open_keys:
                self._clear_index_trigger(
                    idxkey, trig, mode=trig.get("mode"), reason=None, ltp=None, closed=0
                )

    def _live_net_qty(self, symbol, exchange, product, api_key, auth_token, broker) -> int | None:
        from services.positionbook_service import get_positionbook

        try:
            ok, resp, _code = get_positionbook(
                api_key=api_key, auth_token=auth_token, broker=broker
            )
        except Exception as e:
            logger.debug("Positionbook fetch error: %s", e)
            return None
        if not ok or not isinstance(resp, dict) or not isinstance(resp.get("data"), list):
            return None
        ex = (exchange or "").upper()
        pr = (product or "").upper()
        for p in resp["data"]:
            if (
                p.get("symbol") == symbol
                and (p.get("exchange") or "").upper() == ex
                and (p.get("product") or "").upper() == pr
            ):
                try:
                    return int(float(p.get("quantity") or 0))
                except (TypeError, ValueError):
                    return 0
        return 0

    def _mode(self) -> str | None:
        """Current trading mode ('analyze'/'live') for segregating SLs.

        NOT cached here on purpose: get_analyze_mode() is already TTL-cached AND
        invalidated on toggle (set_analyze_mode), so it's both cheap and fresh. A
        local cache would create a window where breach detection (cached mode) and
        exit routing (live get_analyze_mode) disagree right after a toggle — which
        could clear/act on the wrong mode's SL and drop protection. Returns None if
        undeterminable; callers then degrade safely (the exit worker's live-position
        check + the per-exit mode guard still protect).
        """
        try:
            from database.settings_db import get_analyze_mode

            return "analyze" if get_analyze_mode() else "live"
        except Exception:
            return None
        finally:
            self._remove_session("database.settings_db")

    def _resolve_api_key(self) -> str | None:
        from database.auth_db import get_api_key_for_tradingview
        from database.user_db import find_user_by_username

        try:
            user = find_user_by_username()
            if not user:
                return None
            return get_api_key_for_tradingview(user.username)
        finally:
            self._remove_session("database.user_db")
            self._remove_session("database.auth_db")

    def _resolve_auth(self):
        """Resolve (api_key, auth_token, broker) for positionbook + exits.

        Pass the api_key ONLY (auth_token/broker None) and let the service layer
        route by mode — sandbox in analyze mode, live otherwise. Required because
        place_order validates a mandatory `apikey` regardless of auth path, and
        get_positionbook routes by param presence (auth_token+broker would force
        the live book and hide sandbox positions). Returns None if no api_key.
        """
        from database.auth_db import get_api_key_for_tradingview
        from database.user_db import find_user_by_username

        try:
            user = find_user_by_username()
            if not user:
                return None
            api_key = get_api_key_for_tradingview(user.username)
            if not api_key:
                return None
            return api_key, None, None
        finally:
            self._remove_session("database.user_db")
            self._remove_session("database.auth_db")

    def _remove_session(self, module_name: str) -> None:
        try:
            import importlib

            mod = importlib.import_module(module_name)
            sess = getattr(mod, "db_session", None)
            if sess is not None:
                sess.remove()
        except Exception:
            pass

    def _remove_sessions(self) -> None:
        for module_name in (
            "database.scalping_db",
            "database.symbol",
            "database.user_db",
            "database.auth_db",
            "database.settings_db",
            "database.qty_freeze_db",
        ):
            self._remove_session(module_name)


# Module-level singleton + accessors.
scalping_risk_monitor = ScalpingRiskMonitor()


def get_scalping_risk_monitor() -> ScalpingRiskMonitor:
    return scalping_risk_monitor


def start_scalping_risk_monitor() -> None:
    """Start (initial sync) the singleton monitor. Safe to call multiple times."""
    get_scalping_risk_monitor().start()


def notify_sl_changed() -> None:
    """Event hook: an SL was saved/deleted — reconcile the watched symbol set.

    Non-blocking: schedules the reconcile on the monitor's background worker so the
    HTTP request that triggered it returns immediately (sync() does blocking WS
    subscribe calls and must never run on a request thread).
    """
    try:
        get_scalping_risk_monitor().request_sync()
    except Exception as e:
        logger.debug("Scalping risk monitor sync skipped: %s", e)

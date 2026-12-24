"""Single-worker order reconciliation shared by Scalper HTTP and tick workers.

Hold leg_lock across sizing, submission and verification. A placement receipt
is not a fill. Unresolved orders survive the request so a later trigger cannot
blindly send another order. Never use an account-wide cancellation here.
"""

import math
import threading
import time
from dataclasses import dataclass
from utils.real_threading import Lock

Key = tuple[str, str, str, str]  # mode, exchange, symbol, product
entry_gate = threading.RLock()
_paused: set[str] = set()
_guard = Lock()
_locks: dict[Key, threading.RLock] = {}


@dataclass(frozen=True)
class Receipt:
    ids: tuple[str, ...]
    before: int
    expected: int
    entry: bool
    incomplete: bool = False


_pending: dict[Key, Receipt] = {}


def leg_lock(key: Key):
    with _guard:
        if key not in _locks:
            _locks[key] = threading.RLock()
        return _locks[key]


def pause(mode: str, value: bool):
    with entry_gate:
        if value:
            _paused.add(mode)
        else:
            _paused.discard(mode)


def paused(mode: str) -> bool:
    return mode in _paused


def has_pending(key: Key) -> bool:
    with _guard:
        return key in _pending


def pending_keys(mode: str) -> list[Key]:
    with _guard:
        return [key for key in _pending if key[0] == mode]


def position_quantities(rows) -> dict[tuple[str, str, str], int]:
    """Require an unambiguous, complete book before inferring any flat legs."""
    if not isinstance(rows, list):
        raise ValueError("Position book unavailable")
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Incomplete position data")
        leg = tuple(str(row.get(k) or "").strip() for k in ("symbol", "exchange", "product"))
        leg = (leg[0], leg[1].upper(), leg[2].upper())
        try:
            qty = float(row["quantity"])
        except (TypeError, ValueError, KeyError) as exc:
            raise ValueError("Missing position quantity") from exc
        if not all(leg) or not math.isfinite(qty) or not qty.is_integer() or leg in result:
            raise ValueError("Invalid or ambiguous position")
        result[leg] = int(qty)
    return result


def read_position(rows, key: Key) -> tuple[int, float]:
    _, ex, sym, product = key
    quantities = position_quantities(rows)
    if (sym, ex, product) not in quantities:
        return 0, 0.0
    for row in rows:
        if (
            row["symbol"].strip(),
            row["exchange"].strip().upper(),
            row["product"].strip().upper(),
        ) == (sym, ex, product):
            return quantities[(sym, ex, product)], float(row.get("average_price") or 0)
    raise ValueError("Position not found")


def position(key: Key, auth: dict) -> tuple[int, float]:
    from blueprints.scalping import _current_mode, _fast_exit_positionbook

    if _current_mode() != key[0]:
        raise ValueError("Trading mode changed")
    ok, response, _ = _fast_exit_positionbook(mode=key[0], **auth)
    if not ok or not isinstance(response, dict) or response.get("status") == "error":
        raise ValueError("Position book unavailable")
    return read_position(response.get("data"), key)


def error(message, code=409):
    return False, {"status": "error", "message": message}, code


def unresolved():
    return error(
        "Order outcome unconfirmed. Check broker orders and protection before retrying.", 409
    )


def reconcile(key: Key, auth: dict, cancel_entry=False):
    """Return a terminal receipt or None. Caller holds the leg lock."""
    from services.orderstatus_service import get_order_status
    from blueprints.scalping import _current_mode

    with _guard:
        receipt = _pending.get(key)
    if not receipt or _current_mode() != key[0]:
        return None
    failed = receipt.incomplete
    fill = 0.0
    waiting = not receipt.ids
    for order_id in receipt.ids:
        if not order_id:
            waiting = True
            continue
        ok, reply, _ = get_order_status({"orderid": order_id, "strategy": "Scalping"}, **auth)
        data = reply.get("data") if ok and isinstance(reply, dict) else None
        if not isinstance(data, dict) or str(data.get("orderid")) != order_id:
            waiting = True
            continue
        state = str(data.get("order_status", "")).strip().lower()
        if state in ("rejected", "cancelled", "canceled", "expired"):
            failed = True
        elif state in ("complete", "completed", "filled"):
            fill = float(data.get("average_price") or 0)
        else:
            if cancel_entry and receipt.entry and _current_mode() == key[0]:
                from services.cancel_order_service import cancel_order

                cancel_order(order_id, **auth)
            waiting = True
    if waiting:
        return None
    net, avg = position(key, auth)
    if not failed and net != receipt.expected:
        return None  # order book can update before position book
    with _guard:
        _pending.pop(key, None)
    return {
        "status": "error" if failed else "success",
        "message": "One or more orders failed. Check remaining quantity."
        if failed
        else "Fill verified",
        "remaining_quantity": net,
        "average_price": avg,
        "fill_price": fill,
        "orderids": list(receipt.ids),
        "confirmed": not failed,
    }


def refresh_pending(mode: str, auth: dict):
    """Check late broker responses without waiting on a currently submitting leg."""
    for key in pending_keys(mode):
        lock = leg_lock(key)
        if not lock.acquire(False):
            continue
        try:
            if has_pending(key):
                reconcile(key, auth)
        except Exception:
            # Keep the receipt and its warning until both books are available.
            continue
        finally:
            lock.release()


def ready(key: Key, auth: dict) -> bool:
    if not has_pending(key):
        return True
    try:
        return reconcile(key, auth) is not None
    except Exception:
        return False


def execute(key: Key, before: int, delta: int, auth: dict, submit, *, entry=False):
    """Submit once and confirm every child order plus the resulting exposure."""
    from blueprints.scalping import _current_mode

    if _current_mode() != key[0] or (entry and paused(key[0])):
        return error("Entries paused or trading mode changed")
    if has_pending(key):
        return unresolved()
    receipt = Receipt((), before, before + delta, entry)
    with _guard:
        _pending[key] = receipt
    try:
        ok, reply, code = submit()
        if not ok:
            if code < 500 and code != 408:
                with _guard:
                    _pending.pop(key, None)
                return False, reply, code
            return unresolved()
        children = reply.get("results", [reply])
        accepted = [r for r in children if r.get("status") == "success"]
        # Split order services may return HTTP 200 even if one dispatch timed
        # out. Keep known IDs for scoped cancellation, but latch the unknown one.
        ambiguous = False
        if len(accepted) < len(children):
            try:
                from utils.httpx_client import UNANSWERED_ORDER_MESSAGE
            except ImportError:
                UNANSWERED_ORDER_MESSAGE = None
            ambiguous = any(
                (UNANSWERED_ORDER_MESSAGE and r.get("message") == UNANSWERED_ORDER_MESSAGE)
                or r.get("message") == "Failed to place order due to internal error"
                for r in children
                if r.get("status") != "success"
            )
        if children and not accepted and not ambiguous:
            with _guard:
                _pending.pop(key, None)
            return error("All child orders failed", 502)
        ids = tuple(str(r.get("orderid") or "") for r in accepted)
        if ambiguous:
            ids += ("",)
        with _guard:
            _pending[key] = Receipt(
                ids, before, before + delta, entry, len(accepted) != len(children)
            )
        for delay in (0, 0.15, 0.4, 0.8):
            if delay:
                time.sleep(delay)
            result = reconcile(key, auth)
            if result is not None:
                success = result["confirmed"]
                return success, {**reply, **result}, 200 if success else 409
    except Exception:
        # Never retry a write that may have reached the broker.
        import logging

        logging.getLogger(__name__).exception("Scalper order outcome unknown for %s", key)
    return unresolved()

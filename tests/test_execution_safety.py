"""Run with pytest, Flask, SQLAlchemy and pytz. No broker or network access."""

import logging
import sys
import threading
from pathlib import Path
from types import ModuleType
from unittest.mock import Mock

import pytest
from flask import Flask
from sqlalchemy import create_engine


@pytest.fixture
def env(tmp_path, monkeypatch):
    overlay = Path(__file__).resolve().parents[1] / "overlay"

    def stub(name, **attrs):
        module = ModuleType(name)
        vars(module).update(attrs)
        monkeypatch.setitem(sys.modules, name, module)
        return module

    for pkg in ("database", "utils", "services", "blueprints"):
        stub(pkg, __path__=[str(overlay / pkg)])
    for name in (
        "database.scalping_db",
        "blueprints.scalping",
        "services.scalping_execution",
        "services.scalping_risk_monitor_service",
        "services.scalping_risk_guard",
    ):
        monkeypatch.delitem(sys.modules, name, raising=False)
    engine = create_engine("sqlite:///" + str(tmp_path / "test.sqlite"))
    stub("database.engine_factory", create_db_engine=lambda: engine)
    stub("utils.logging", get_logger=logging.getLogger)
    stub("utils.latency_monitor", track_latency=lambda _: lambda f: f)
    stub("utils.session", check_session_validity=lambda f: f)
    stub("utils.real_threading", RLock=threading.RLock, Lock=threading.Lock)
    stub("database.auth_db", get_api_key_for_tradingview=Mock())
    stub("database.settings_db", get_analyze_mode=lambda: True)
    for name, func in [
        ("expiry", "get_expiry_dates"),
        ("history", "get_history"),
        ("option_chain", "get_option_chain"),
    ]:
        stub("services." + name + "_service", **{func: Mock()})
    stub("extensions", socketio=Mock())
    stub("services.orderstatus_service", get_order_status=Mock())
    stub("services.place_order_service", place_order=Mock())
    stub("services.cancel_order_service", cancel_order=Mock())
    from database import scalping_db as db
    from blueprints import scalping as api
    from services import scalping_execution as run, scalping_risk_monitor_service as monitor

    db.Base.metadata.create_all(engine)
    app = Flask(__name__)
    app.testing = True
    app.register_blueprint(api.scalping_bp)
    monkeypatch.setattr(api, "_resolve_session_auth", lambda: (None, None, "mock", None, None))
    monkeypatch.setattr(api, "_notify_risk_monitor", lambda: None)
    mon = monitor.ScalpingRiskMonitor()
    monkeypatch.setattr(mon, "_trigger_risk_resync", Mock())
    monkeypatch.setattr(mon, "_ensure_reconciler", Mock())
    monkeypatch.setattr(mon, "_resolve_auth", lambda: ("mock", None, None))
    monkeypatch.setattr(mon, "request_sync", Mock())
    monkeypatch.setattr(run, "time", Mock())
    key = ("analyze", "NSE", "ABC", "MIS")
    yield app.test_client(), db, api, run, mon, key
    db.db_session.remove()
    engine.dispose()
    for name in (
        "database.scalping_db",
        "blueprints.scalping",
        "services.scalping_execution",
        "services.scalping_risk_monitor_service",
        "services.scalping_risk_guard",
    ):
        sys.modules.pop(name, None)


def entry(db):
    return db.upsert_index_entry(
        dict(
            entry_id="a",
            mode="analyze",
            symbol="NIFTY",
            exchange="NSE_INDEX",
            fo_exchange="NFO",
            expiry="31DEC26",
            option_type="CE",
            trigger_price=25000,
            sl_price=24950,
            tp_price=25100,
            trigger_dir="above",
            product="MIS",
            lots=1,
        )
    )


def book(q=0, product="MIS"):
    return (
        True,
        {
            "status": "success",
            "data": [
                dict(exchange="NSE", symbol="ABC", product=product, quantity=q, average_price=100)
            ],
        },
        200,
    )


def status(value="complete"):
    sys.modules["services.orderstatus_service"].get_order_status.side_effect = lambda req, **kw: (
        True,
        {"data": dict(orderid=req["orderid"], order_status=value, average_price=100)},
        200,
    )


def ack():
    return True, dict(status="success", orderid="A"), 200


def test_cancel_and_claim_are_mutually_exclusive(env):
    client, db, *_ = env
    e = entry(db)
    res = client.delete("/scalping/api/index_entry", json={"entry_id": "a"})
    assert res.json["deleted"] and not db.claim_index_entry(e)
    e = entry(db)
    assert db.claim_index_entry(e) and not db.claim_index_entry(e)
    assert client.delete("/scalping/api/index_entry", json={"entry_id": "a"}).status_code == 409


def test_edit_invalidates_queued_snapshot(env):
    _, db, *_ = env
    stale = entry(db)
    fresh = db.upsert_index_entry({**stale, "lots": 2})
    assert not db.claim_index_entry(stale)
    assert db.claim_index_entry(fresh)


def test_delete_failure_is_not_cancellation(env, monkeypatch):
    client, db, *_ = env
    entry(db)
    monkeypatch.setattr(db.db_session, "commit", Mock(side_effect=RuntimeError()))
    assert client.delete("/scalping/api/index_entry", json={"entry_id": "a"}).status_code == 503
    assert len(db.get_active_index_entries("analyze")) == 1


def test_mode_mismatch(env):
    client, db, *_ = env
    entry(db)
    assert (
        client.delete(
            "/scalping/api/index_entry", json={"entry_id": "a"}, headers={"X-Scalper-Mode": "live"}
        ).status_code
        == 409
    )
    assert len(db.get_active_index_entries("analyze")) == 1


def test_unknown_mode_does_not_load_sandbox_or_live(env, monkeypatch):
    *_, mon, key = env
    mon._states = {"leg": {"mode": "analyze"}}
    monkeypatch.setattr(mon, "_mode", lambda: None)
    read = Mock()
    mon._sync_from(read, 1)
    read.assert_not_called()
    assert "leg" in mon._states


def test_risk_query_failure_blocks_entry_but_allows_exit(env, monkeypatch):
    client, db, api, run, mon, key = env

    def fail(**kw):
        raise RuntimeError()

    monkeypatch.setattr(db, "get_or_create_daily_risk_state", fail)
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(side_effect=[book(), book(2), book()]))
    req = dict(exchange="NSE", symbol="ABC", product="MIS", quantity=2, action="BUY")
    assert client.post("/scalping/api/order", json=req).status_code == 503
    sys.modules["services.place_order_service"].place_order.assert_not_called()
    status()
    monkeypatch.setattr(api, "_reducing_exit", Mock(return_value=ack()))
    assert client.post("/scalping/api/close_leg", json={**req, "action": "SELL"}).json["confirmed"]


def test_partial_close_preserves_stop(env, monkeypatch):
    client, db, api, run, mon, key = env
    db.upsert_sl_state(
        dict(exchange="NSE", symbol="ABC", product="MIS", mode="analyze", initial_sl=98)
    )
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(side_effect=[book(2), book(1)]))
    monkeypatch.setattr(api, "_reducing_exit", Mock(return_value=ack()))
    status()
    res = client.post(
        "/scalping/api/close_leg",
        json=dict(exchange="NSE", symbol="ABC", product="MIS", quantity=1, action="SELL"),
    )
    assert res.json["remaining_quantity"] == 1 and len(db.get_active_sl_states("analyze")) == 1


def test_pending_order_prevents_second_exit(env, monkeypatch):
    client, db, api, run, mon, key = env
    status("open")
    called = Mock(return_value=ack())
    monkeypatch.setattr(api, "_reducing_exit", called)
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(return_value=book(2)))
    for _ in range(2):
        assert not api.submit_exit(key, 2, 2, {})[0]
    assert called.call_count == 1 and run.has_pending(key)


def test_partial_split_and_fresh_reentry(env, monkeypatch):
    _, _, api, run, _, key = env
    status()
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(side_effect=[book(2), book(), book()]))
    ok, resp, _ = run.execute(
        key,
        4,
        -4,
        {},
        lambda: (True, {"status": "success", "results": [ack()[1], {"status": "error"}]}, 200),
    )
    assert not ok and resp["remaining_quantity"] == 2
    assert run.execute(key, 2, -2, {}, ack)[0]
    # Another position on the same contract has independent exit intent.
    assert run.execute(key, 4, -4, {}, ack)[0]


def test_failed_tracking_read_never_reports_flat(env, monkeypatch):
    _, db, api, *_ = env
    monkeypatch.setattr(db.db_session, "query", Mock(side_effect=RuntimeError()))
    assert not api.execute_scalping_close_all("analyze", "mock")[0]
    with pytest.raises(RuntimeError):
        db.get_active_sl_states("analyze")
    with pytest.raises(RuntimeError):
        db.get_or_create_daily_risk_state("analyze")


def test_same_symbol_different_products(env, monkeypatch):
    _, db, api, run, _, _ = env
    for product in ("CNC", "MIS"):
        db.track_symbol("ABC", "NSE", product)
        db.upsert_index_trigger(
            dict(
                symbol="INDEX",
                exchange="NSE_INDEX",
                leg_symbol="ABC",
                leg_exchange="NSE",
                leg_product=product,
                mode="analyze",
                high_target=120,
            )
        )
    monkeypatch.setattr(
        api, "_fast_exit_positionbook", Mock(side_effect=[book(1, "CNC"), book(0, "CNC"), book(2)])
    )
    monkeypatch.setattr(
        api, "_reducing_exit", Mock(side_effect=[ack(), (False, {"message": "Rejected"}, 400)])
    )
    status()
    ok, resp, _ = api.execute_scalping_close_all("analyze", "mock")
    assert not ok and len(resp["results"]) == 2
    assert [r["leg_product"] for r in db.get_active_index_triggers("analyze")] == ["MIS"]


def test_unconfirmed_protection_does_not_rebuy(env, monkeypatch):
    client, db, api, run, mon, key = env
    ent = entry(db)
    monkeypatch.setattr(
        api, "_resolve_atm_option_contract", lambda *a: ({"symbol": "ABC", "lotsize": 1}, None)
    )
    buy = Mock(return_value=ack())
    monkeypatch.setattr(api, "_place_entry_buy", buy)
    monkeypatch.setattr(db, "upsert_index_trigger", Mock(return_value=None))
    monkeypatch.setattr(run, "position", Mock(side_effect=[(0, 0), (1, 100), (1, 100)]))
    status()
    mon._entry_worker("a", ent, 25000)
    mon._entry_worker("a", ent, 25001)
    assert buy.call_count == 1
    payload = sys.modules["extensions"].socketio.emit.call_args.args[1]
    assert payload["executed"] and "NOT confirmed" in payload["error"]


def test_emergency_is_scoped_and_pauses_entries(env):
    client, db, api, run, _, _ = env
    entry(db)
    db.upsert_index_entry({**entry(db), "mode": "live"})
    result = client.post("/scalping/api/emergency", json={"mode": "analyze"})
    assert result.json["confirmed"] and run.paused("analyze")
    assert not db.get_active_index_entries("analyze")
    assert len(db.get_active_index_entries("live")) == 1
    assert not run.paused("live")
    client.post("/scalping/api/emergency", json={"mode": "analyze", "resume": True})
    assert not run.paused("analyze")


@pytest.mark.parametrize("bad_quantity", [None, "", float("nan"), "garbled", 0.5])
def test_malformed_position_data_cannot_establish_flat(env, bad_quantity):
    _, _, _, run, _, key = env
    with pytest.raises(ValueError):
        run.read_position(book(bad_quantity)[1]["data"], key)


def test_late_fill_reconciles_without_a_second_exit(env, monkeypatch):
    _, _, api, run, _, key = env
    status("open")
    order = Mock(return_value=ack())
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(return_value=book()))
    assert not run.execute(key, 1, -1, {}, order)[0]
    assert run.has_pending(key)
    status()
    run.refresh_pending("live", {})
    assert run.has_pending(key)
    run.refresh_pending("analyze", {})
    assert not run.has_pending(key)
    order.assert_called_once()


def test_transport_timeout_never_resubmits(env):
    _, _, _, run, _, key = env
    order = Mock(side_effect=TimeoutError())
    assert not run.execute(key, 1, -1, {}, order)[0]
    run.refresh_pending("analyze", {})
    assert not run.ready(key, {})
    assert not run.execute(key, 1, -1, {}, order)[0]
    order.assert_called_once()


def test_split_order_with_lost_response_is_not_retried(env, monkeypatch):
    _, _, api, run, _, key = env
    http = ModuleType("utils.httpx_client")
    http.UNANSWERED_ORDER_MESSAGE = "Check order book"
    monkeypatch.setitem(sys.modules, "utils.httpx_client", http)
    status()
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(return_value=book(1)))
    split = Mock(
        return_value=(
            True,
            {
                "status": "success",
                "results": [
                    ack()[1],
                    {"status": "error", "message": http.UNANSWERED_ORDER_MESSAGE},
                ],
            },
            200,
        )
    )
    assert not run.execute(key, 2, -2, {}, split)[0]
    assert not run.ready(key, {})
    assert not run.execute(key, 1, -1, {}, split)[0]
    split.assert_called_once()


def test_manual_sell_reducing_a_long_is_not_a_new_short(env, monkeypatch):
    client, db, api, run, mon, key = env
    monkeypatch.setattr(api, "_fast_exit_positionbook", Mock(side_effect=[book(3), book(2)]))
    monkeypatch.setattr(
        sys.modules["services.scalping_risk_monitor_service"],
        "get_scalping_risk_monitor",
        lambda: mon,
    )
    sys.modules["services.place_order_service"].place_order.return_value = ack()
    status()
    db.upsert_sl_state(
        dict(exchange="NSE", symbol="ABC", product="MIS", mode="analyze", initial_sl=98, side="BUY")
    )
    res = client.post(
        "/scalping/api/order",
        json=dict(exchange="NSE", symbol="ABC", product="MIS", quantity=1, action="SELL"),
    )
    assert res.json["reduction"] and res.json["remaining_quantity"] == 2
    assert db.get_active_sl_states("analyze")[0]["side"] == "BUY"

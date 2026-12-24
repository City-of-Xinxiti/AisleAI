"""Run the signed gateway, Rank and Pilot against a temporary catalogue."""

import asyncio
import json
import os
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from datetime import UTC
from uuid import uuid4

import httpx
import pytest


@pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")
def test_stack(tmp_path):
    from aislerank.data.shared import connect, migrate

    dsn = os.environ["TEST_PILOT_DSN"]
    engine = connect(dsn)
    migrate(engine)
    engine.dispose()
    with ExitStack() as leases:
        sockets = [leases.enter_context(socket.socket()) for _ in range(3)]
        for sock in sockets:
            sock.bind(("127.0.0.1", 0))
        rank, pilot, gateway = [str(s.getsockname()[1]) for s in sockets]
    key, service = uuid4().hex, uuid4().hex
    prefix = "http://127.0.0.1:"
    file = tmp_path / "catalog.jsonl"
    file.write_text(
        "\n".join(
            json.dumps({"parent_asin": "guitar" + i, "title": "Electric guitar"})
            for i in ("", "2", "3", "4")
        )
    )
    experiments = json.dumps(
        [
            {"id": "search-6", "layer": "search", "variants": {"base": 100}},
            {"id": "rec-6", "layer": "recommendation", "variants": {"itemcf": 100}},
        ]
    )
    env = dict(
        os.environ,
        RANK_EXPERIMENTS=experiments,
        GATEWAY_EXPERIMENTS=experiments,
        RANK_CATALOG_PATH=str(file),
        RANK_ACCOUNT_SECRET=uuid4().hex,
        RANK_AD_MODE="fixed",
        RANK_EXPLORE="ucb",
        RANK_REALTIME_PROFILE="true",
        RANK_POSTGRES_DSN=dsn,
        RANK_GATEWAY_SECRET=key,
        RANK_PILOT_SECRET=service,
        PILOT_GATEWAY_SECRET=key,
        PILOT_SERVICE_SECRET=service,
        PILOT_DATABASE_PATH=dsn,
        PILOT_RANK_BASE_URL=prefix + rank,
        PILOT_COMMERCE_METRICS="true",
        PILOT_METRICS_ENABLED="true",
        GATEWAY_ADDR="127.0.0.1:" + gateway,
        GATEWAY_RANK_URL=prefix + rank,
        GATEWAY_PILOT_URL=prefix + pilot,
        GATEWAY_RANK_SECRET=key,
    )
    binary = tmp_path / "gateway"
    subprocess.run(
        ["go", "build", "-o", binary, "./cmd/gateway"], cwd="gateway", check=True
    )
    with ExitStack() as stack:
        for module, port in [("aislerank", rank), ("aislepilot", pilot), ("", gateway)]:
            cmd = (
                [sys.executable, "-m", "uvicorn", module + ".main:app", "--port", port]
                if module
                else [binary]
            )
            server = stack.enter_context(subprocess.Popen(cmd, env=env))
            stack.callback(server.terminate)
        with httpx.Client(base_url=prefix + gateway, trust_env=False) as client:
            for _ in range(120):
                try:
                    if client.get("/readyz").status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(0.1)
            else:
                pytest.fail("readiness")
            assert (
                client.get("/api/rank/v1/products/search?q=guitar").json()["items"][0][
                    "product_id"
                ]
                == "guitar"
            )
            args = {
                "json": {"message": "记住偏好：轻便"},
                "headers": {"Idempotency-Key": "first"},
            }
            response = client.post("/api/pilot/v1/chat", **args)
            assert response.status_code == 200, response.text
            sid = response.json()["session_id"]
            assert client.post("/api/pilot/v1/chat", **args).json()["session_id"] == sid
            assert (
                client.get("/api/pilot/v1/preferences").json()["items"][0]["text"]
                == "轻便"
            )
            stream = client.post(
                "/api/pilot/v1/chat/stream",
                json={"session_id": sid, "message": "查看购物偏好"},
            )
            assert "event: done" in stream.text and "轻便" in stream.text

            async def rank_roundtrip():
                from aislepilot.integrations.identity import principal
                from aislepilot.integrations.rank import RankClient
                from aislepilot.schemas.catalog import SearchRequest
                from aislepilot.schemas.chat import ChatResponse

                user = client.cookies["aisle_session"].split(".")[0]
                principal.set(user)
                api = RankClient(prefix + rank, secret=service)
                found = await api.search_products(SearchRequest(query="吉他"))
                card = found.items[0]
                detail = await api.get_product(
                    card.product_id,
                    dataset=card.source.dataset,
                    record_id=card.source.record_id,
                )
                assert detail.item.product_id == card.product_id
                assert (await api.recommendations(user)).user_id == user
                return await api.register(
                    ChatResponse(session_id=sid, products=[card], reply="吉他"),
                    found.catalog_id,
                )

            list_id = asyncio.run(rank_roundtrip())
            event = {
                "request_id": list_id,
                "event_id": uuid4().hex,
                "kind": "impression",
                "session_id": sid,
                "user_id": "browser",
                "position": 1,
                "product_id": "guitar",
            }
            assert client.post("/api/rank/v1/events", json=event).json() == {
                "recorded": True
            }
            assert client.delete("/api/pilot/v1/sessions/" + sid).json()["deleted"]
            assert "gateway_requests_total" in client.get("/metrics").text
            assert (
                "pilot_stage_seconds_count"
                in client.get(prefix + pilot + "/metrics").text
            )
            from sqlalchemy import text

            client.headers["X-Aisle-App"] = "web"
            data = {
                "email": "demo" + uuid4().hex + "@example.com",
                "password": uuid4().hex,
            }
            auth = client.post(
                "/api/auth/v1/register",
                json={**data, "merge": True, "favorites": ["guitar"]},
            )
            assert auth.status_code == 200, auth.text
            owner = auth.json()["id"]
            assert client.get("/api/auth/v1/me").json()["id"] == owner
            assert client.post("/api/auth/v1/refresh").status_code == 403
            client.headers["X-Aisle-CSRF"] = client.cookies["aisle_csrf"]
            assert client.get("/api/admin/v1/users").status_code == 403
            assert client.get("/api/admin/v1/tool-audits").status_code == 403
            error = {"kind": "script", "code": "TypeError", "version": "test"}
            for flag in (True, False):
                assert (
                    client.post("/api/rank/v1/client-errors", json=error)
                    .raise_for_status()
                    .json()["recorded"]
                    is flag
                )
            assert (
                client.post(
                    "/api/rank/v1/client-errors", json={**error, "message": "private"}
                ).status_code
                == 422
            )
            with engine.begin() as db:
                db.execute(
                    text("update shoppers set role='admin' where id=:u"), {"u": owner}
                )
            diag = client.get("/api/analytics/v1/diagnostics").raise_for_status().json()
            assert diag["errors"] and diag["prompts"]
            assert (
                client.get("/api/admin/v1/tool-audits?tool=test")
                .raise_for_status()
                .json()
                == []
            )
            rec = client.get(
                "/api/rank/v1/recommendations?user_id=test&top_k=3"
            ).raise_for_status()
            assert rec.json()["items"]
            ads = "/api/ads/v1/campaigns"
            ad = client.post(
                ads,
                json={
                    "name": "Test",
                    "product_id": "guitar",
                    "keywords": ["guitar"],
                    "bid": 1,
                    "hourly": 1,
                    "daily": 1,
                },
            )
            assert ad.status_code == 200, ad.text
            assert (
                client.post(ads + "/" + ad.json()["id"] + "/approve").status_code == 200
            )
            search = "/api/rank/v1/products/search?q=guitar"
            from concurrent.futures import ThreadPoolExecutor

            with ThreadPoolExecutor(max_workers=8) as pool:
                pages = list(
                    pool.map(
                        lambda _: client.get(search).raise_for_status().json(),
                        range(12),
                    )
                )
            winners = [
                page
                for page in pages
                if any(item.get("ad_id") for item in page["items"])
            ]
            assert len(winners) == 1
            result = winners[0]
            assert result["items"][2]["ad_id"] == ad.json()["ad_id"], result
            for kind in ("click", "impression", "click", "click"):
                res = client.post(
                    "/api/rank/v1/events",
                    json={
                        **event,
                        "session_id": None,
                        "request_id": result["request_id"],
                        "position": 3,
                        "event_id": uuid4().hex,
                        "kind": kind,
                    },
                )
                assert res.status_code == 200, res.text
            assert client.get(ads).json()[0]["spend"] == 1
            assert not any(i.get("ad_id") for i in client.get(search).json()["items"])
            from datetime import datetime

            from aislerank.commerce.imports import ingest

            with engine.begin() as db:
                ingest(db, {"tasks": {"all": {"rate": 0.8}}}, "agent", "test")
                order = {
                    "order_id": uuid4().hex,
                    "request": result["request_id"],
                    "position": 3,
                    "cents": 500,
                    "paid": datetime.now(UTC),
                }
                ingest(db, [order, order], "orders")
            dwell = {
                **event,
                "session_id": None,
                "kind": "view",
                "dwell_ms": 2510,
                "request_id": result["request_id"],
                "event_id": uuid4().hex,
                "position": 3,
            }
            for flag in (True, False):
                assert (
                    client.post("/api/rank/v1/events", json=dwell)
                    .raise_for_status()
                    .json()["recorded"]
                    is flag
                )
            assert (
                client.post(
                    "/api/rank/v1/events", json={**dwell, "dwell_ms": -1}
                ).status_code
                == 422
            )
            summary6 = (
                client.get("/api/analytics/v1/experiments").raise_for_status().json()
            )
            assert all(
                (r["experiment"] == "search-6") == (r["surface"] == "search")
                for r in summary6
            )
            assert any(
                r["experiment"] == "search-6"
                and r["served"].startswith("base/")
                and r["orders"] == 1
                for r in summary6
            ), summary6
            assert any(
                r["experiment"] == "rec-6" and r["served"].startswith("itemcf")
                for r in summary6
            )
            ad_report = client.get("/api/analytics/v1/ads").raise_for_status().json()
            assert any(int(r["last_cents"]) == 500 for r in ad_report["credit"])
            summary = client.get("/api/analytics/v1/summary").raise_for_status().json()
            assert any(row["surface"] == "agent" for row in summary)
            assert any(
                float(row["cvr"] or 0) == 1 and row["ad_clicks"] == 1 for row in summary
            )
            assert (
                client.get("/api/analytics/v1/offline?version=test").json()[0]["value"]
                == 0.8
            )
            assert (
                client.post(
                    "/api/users/v1/shelf",
                    json={"kind": "favorites", "item": "guitar", "add": True},
                ).status_code
                == 200
            )
            assert client.get("/api/auth/v1/me").json()["favorites"] == ["guitar"]
            with httpx.Client(
                base_url=prefix + gateway,
                trust_env=False,
                headers={"X-Aisle-App": "web"},
            ) as merchant:
                uid = (
                    merchant.post(
                        "/api/auth/v1/register",
                        json={
                            "email": uuid4().hex + "@example.org",
                            "password": uuid4().hex,
                        },
                    )
                    .raise_for_status()
                    .json()["id"]
                )
                merchant.headers["X-Aisle-CSRF"] = merchant.cookies["aisle_csrf"]
                assert merchant.get(ads).status_code == 403
                assert not merchant.get("/api/users/v1/export").json()["rank_activity"]
                grant = "/api/admin/v1/users/" + uid + "/"
                assert client.post(grant + "advertiser").status_code == 200
                assert merchant.get(ads).json() == []
                assert (
                    merchant.post(ads + "/" + ad.json()["id"] + "/approve").status_code
                    == 403
                )
                assert client.post(grant + "shopper").status_code == 200
                assert merchant.get(ads).status_code == 403
                assert merchant.delete("/api/users/v1/account").status_code == 200
            assert client.get("/api/admin/v1/retention").status_code == 200
            assert client.get("/api/users/v1/export").json()["rank_activity"]
            assert client.delete("/api/users/v1/history").status_code == 200
            assert not client.get("/api/users/v1/export").json()["rank_activity"]
            assert client.post("/api/auth/v1/refresh").status_code == 200
            client.headers["X-Aisle-CSRF"] = client.cookies["aisle_csrf"]
            assert client.post("/api/auth/v1/logout").status_code == 200
            assert client.post("/api/auth/v1/login", json=data).status_code == 200
            client.headers["X-Aisle-CSRF"] = client.cookies["aisle_csrf"]
            if os.getenv("AISLE_BROWSER_TEST") == "1":
                subprocess.run(
                    ["npm", "run", "test:e2e", "--", "commerce.spec.ts"],
                    cwd="frontend",
                    check=True,
                    env=dict(
                        os.environ,
                        GATEWAY_PROXY_TARGET=prefix + gateway,
                        AISLE_TEST_ADMIN=data["email"],
                        AISLE_TEST_PASSWORD=data["password"],
                    ),
                )
            assert client.delete("/api/users/v1/account").status_code == 200


@pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")
def test_cleanup_preview_and_expiry():
    from aislerank.commerce.retention import cleanup
    from aislerank.data.shared import connect, migrate
    from sqlalchemy import text

    engine = connect(os.environ["TEST_PILOT_DSN"])
    migrate(engine)
    with engine.connect() as db:
        owner = uuid4().hex
        args = {
            "u": owner,
            "state": json.dumps(
                {"receipts": {"old": {"saved": 1}, "new": {"saved": int(time.time())}}}
            ),
        }
        db.execute(
            text(
                "insert into chats(owner,sid,state,updated) values(:u,'old',:state,now()-interval '91 days'),(:u,'new',:state,now())"
            ),
            args,
        )
        db.execute(text("insert into preferences values(:u,'[]')"), args)
        db.execute(
            text("insert into preference_metadata values(:u,:records)"),
            {"u": owner, "records": json.dumps([{"text": "expired", "updated_at": 1}])},
        )
        check = text("select count(*) from chats where owner=:u")
        assert cleanup(db)["counts"]["chats"] >= 1
        assert db.execute(check, args).scalar() == 2
        assert cleanup(db, True)["counts"]["preferences"] >= 1
        assert db.execute(check, args).scalar() == 1
        assert list(
            json.loads(
                db.execute(
                    text("select state from chats where owner=:u"), args
                ).scalar()
            )["receipts"]
        ) == ["new"]
        assert cleanup(db)["counts"]["receipts"] == 0
        db.rollback()
    engine.dispose()


def test_local_retention(tmp_path):
    import sqlite3

    from aislepilot.memory.store import SessionState, SessionStore
    from retention_local import files, sweep

    path = tmp_path / "pilot.sqlite3"
    store = SessionStore(path=str(path))
    store.save(SessionState(session_id="fresh", visitor="one"), False)
    with sqlite3.connect(path) as db:
        db.execute(
            "insert into chats values('one','old',?)",
            (json.dumps({"last_activity": 1}),),
        )
    assert sweep(path)["chats"] == 1
    assert sweep(path, True)["chats"] == 1
    assert sweep(path)["chats"] == 0
    trace = tmp_path / "traces.jsonl"
    trace.touch()
    os.utime(trace, (1, 1))
    assert files(tmp_path) == 1 and trace.exists()
    assert files(tmp_path, True) == 1 and not trace.exists()


@pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")
def test_ad_auction_and_limits():
    from types import SimpleNamespace

    from aislerank.commerce.ads import mix
    from aislerank.data.shared import connect, migrate
    from aislerank.schemas.catalog import Product, SearchRequest, SearchResponse
    from redis import RedisError
    from sqlalchemy import text

    class Offline:
        def mget(self, keys):
            raise RedisError()

    engine = connect(os.environ["TEST_PILOT_DSN"])
    migrate(engine)
    store = SimpleNamespace(engine=engine, cache=Offline())
    actors = [uuid4().hex for _ in range(2)]
    cards = [
        Product(
            product_id=uuid4().hex,
            title="Acme Guitar",
            source={"dataset": "demo", "record_id": "x"},
            price=60,
            currency="USD",
        )
        for _ in range(5)
    ]
    page = SearchResponse(catalog_id="v", query="guitar", items=cards)
    query = SearchRequest(query="guitar")
    user = uuid4().hex

    def search(mode="auction"):
        return mix(store, page, query, user, uuid4().hex, mode)

    target = json.dumps(
        {
            "keywords": ["guitar"],
            "category": "guitar",
            "brand": "acme",
            "low": 40,
            "high": 70,
            "currency": "USD",
        }
    )
    try:
        with engine.begin() as db:
            for i, actor in enumerate(actors):
                args = {
                    "u": actor,
                    "item": cards[i + 3].product_id,
                    "target": target,
                    "bid": 9 - i * 4,
                }
                db.execute(
                    text(
                        "insert into shoppers(id,email,password,role) values(:u,:u,'fixture','advertiser')"
                    ),
                    args,
                )
                db.execute(
                    text(
                        "insert into campaigns values(:u,:u,'test','active',0,253402300799,100,50)"
                    ),
                    args,
                )
                db.execute(
                    text(
                        "insert into ad_groups values(:u,:u,cast(:target as jsonb),:bid,1)"
                    ),
                    args,
                )
                db.execute(
                    text(
                        "insert into creatives values(:u,:u,:item,'demo','x','acme','guitar','Acme Guitar')"
                    ),
                    args,
                )
        assert search("off") is page
        with engine.begin() as db:
            db.execute(
                text("select id from campaigns where id=:u for update"),
                {"u": actors[0]},
            )
            assert search() is page
        assert (
            mix(
                store,
                page,
                query,
                user,
                uuid4().hex,
                "auction",
                pricing="gsp",
                holdout=100,
            )
            is page
        )
        for pricing in ("gsp", "vcg"):
            offer = mix(
                store,
                page,
                query,
                user + pricing,
                uuid4().hex,
                "auction",
                pricing=pricing,
            )
            assert offer.items[1].ad_id == actors[0]
        with engine.connect() as db:
            assert db.scalar(
                text("select control from ad_trials where visitor=:u"), {"u": user}
            )
            prices = dict(
                db.execute(
                    text(
                        "select pricing,price::float from ad_delivery where campaign=:u"
                    ),
                    {"u": actors[0]},
                ).all()
            )
            assert prices == {"gsp": 5.001, "vcg": 5}
        assert search().items[1].ad_id == actors[0]
        assert search().items[2].ad_id == actors[1]
        assert search() is page
        with engine.connect() as db:
            assert dict(
                db.execute(
                    text("select campaign,price from ad_delivery where visitor=:u"),
                    {"u": user},
                ).all()
            ) == {actors[0]: 6, actors[1]: 1}
    finally:
        with engine.begin() as db:
            db.execute(text("delete from ad_trials where visitor=:u"), {"u": user})
            db.execute(
                text("delete from ad_delivery where campaign=any(:ids)"),
                {"ids": actors},
            )
            db.execute(text("delete from shoppers where id=any(:ids)"), {"ids": actors})
        engine.dispose()

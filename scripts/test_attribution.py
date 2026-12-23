import os
from uuid import uuid4

import pytest
from aislerank.config import Settings


@pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")
def test_displayed_order(tmp_path):
    import json

    from aislepilot.integrations.identity import ServiceAuth, principal
    from aislerank.data.shared import migrate
    from aislerank.main import create_app
    from fastapi.testclient import TestClient
    from sqlalchemy import text

    path = tmp_path / "catalog.jsonl"
    path.write_text(
        "".join(
            json.dumps({"parent_asin": str(i), "title": f"Acoustic Guitar {i}"}) + "\n"
            for i in range(3)
        )
    )
    config = Settings(
        postgres_dsn=os.environ["TEST_PILOT_DSN"],
        catalog_path=path,
        pilot_secret="p" * 32,
        gateway_secret="g" * 32,
    )
    app = create_app(config)
    engine = app.state.service.feedback.engine
    migrate(engine)
    user = uuid4().hex
    token = principal.set(user)
    try:
        with TestClient(app) as client:
            auth = ServiceAuth("p" * 32)
            res = client.get("/v1/products/search?q=guitar", auth=auth)
            assert res.status_code == 200, res.text
            catalog = res.json()
            cards = [
                [p["product_id"], p["source"]["dataset"], p["source"]["record_id"]]
                for p in reversed(catalog["items"])
            ]
            assert len(cards) == 3
            response = client.post(
                "/v1/pilot/lists",
                auth=auth,
                json={
                    "cards": cards,
                    "catalog": catalog["catalog_id"],
                    "session_id": "sid",
                },
            )
            assert response.status_code == 200, response.text
            event = {
                "event_id": user,
                "user_id": "unused",
                "session_id": "sid",
                "product_id": cards[0][0],
                "request_id": response.json()["request_id"],
                "position": 1,
                "kind": "click",
            }
            assert client.post("/v1/events", auth=auth, json=event).json() == {
                "recorded": True
            }
            assert client.post("/v1/events", auth=auth, json=event).json() == {
                "recorded": False
            }
            assert (
                client.post(
                    "/v1/events", auth=auth, json={**event, "position": 2}
                ).status_code
                == 409
            )
            with engine.connect() as db:
                assert db.execute(
                    text("select session_id,visitor from rank_activity where id=:id"),
                    {"id": user},
                ).one() == ("sid", user)
    finally:
        principal.reset(token)
        engine.dispose()


@pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")
def test_sqlite_import(tmp_path):
    import sqlite3

    from aislerank.api.routes import Event
    from aislerank.data.shared import SharedFeedback, migrate
    from aislerank.data.worker import import_events
    from aislerank.recommendation.recommender import Feedback

    store = SharedFeedback(Settings(postgres_dsn=os.environ["TEST_PILOT_DSN"]))
    migrate(store.engine)
    try:
        for legacy in (True, False):
            path = tmp_path / f"{legacy}.db"
            event = Event(
                event_id=uuid4().hex,
                user_id="user",
                product_id="item",
                request_id="list",
                position=1,
                kind="click",
                session_id="sid",
                trace_id="trace",
                assignments={"a": "b"},
            )
            Feedback(path).record(event)
            if legacy:
                with sqlite3.connect(path) as db:
                    db.execute("drop table event_trace")
            assert import_events(store, path, "legacy")[0] == 1
    finally:
        store.engine.dispose()

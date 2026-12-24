import os
from uuid import uuid4

import pytest

pytestmark = pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")


def test_auction_prices():
    from types import SimpleNamespace

    from aislerank.commerce.auction import clear

    ads = [
        SimpleNamespace(id=k, ad_id=k, owner=k, bid=b, target={"billing": mode})
        for k, b, mode in [("one", 100, "ocpm"), ("two", 10, "cpc")]
    ]
    offers = [(100, ad) for ad in ads]
    p = {"one": (0.1, 0.2), "two": (0.1, 0.3)}
    vcg = clear(offers, p, "vcg", 1)
    gsp = clear(offers, p, "gsp", 1)
    assert vcg[0].id == "one" and vcg[1] == 1 and gsp[1] > vcg[1]
    assert clear(offers, p, "gsp", 3000) is None
    assert clear(offers, {}, "legacy", 1)[0].id == "two"


def test_credit_and_control():
    from aislerank.commerce.ads import settle
    from aislerank.commerce.auction import attribution, lift
    from aislerank.data.shared import connect, migrate
    from sqlalchemy import text

    e = connect(os.environ["TEST_PILOT_DSN"])
    migrate(e)
    with e.connect() as db:
        prefix = uuid4().hex
        for i in range(3):
            args = {
                "r": prefix + str(i),
                "v": prefix if i < 2 else prefix + "control",
                "id": prefix,
                "hold": i == 2,
                "i": i,
            }
            db.execute(
                text("""insert into rank_lists(id,visitor,catalog,strategy,cards,created)
             values(:r,:v,'test','x','[["item","s","1"]]',now()-interval '25 hours')"""),
                args,
            )
            db.execute(
                text(
                    """insert into ad_trials values(:r,:v,:hold,:id,now()-interval '25 hours')"""
                ),
                args,
            )
            if i == 2:
                continue
            db.execute(
                text("""insert into ad_delivery(request,ad_id,campaign,visitor,position,price,billing)
                values(:r,:id,:r,:v,1,2,'ocpm')"""),
                args,
            )
            row = {"id": prefix, "request": args["r"], "visitor": prefix, "position": 1}
            for kind in ("impression", "impression", "click", "click"):
                settle(db, {**row, "kind": kind})
            db.execute(
                text("""update ad_delivery set created=now()-interval '25 hours',
             clicked=now()-interval '25 hours'+:i*interval '1 minute' where request=:r"""),
                args,
            )
        db.execute(
            text(
                """insert into attributed_orders values(:id,:r,1,now()-interval '24 hours',100)"""
            ),
            {"id": prefix, "r": prefix + "1"},
        )
        credit = {r["campaign"]: r for r in attribution(db, None, None)}
        assert credit[prefix + "0"]["multi_cents"] == 50
        assert credit[prefix + "1"]["last_cents"] == 100
        assert credit[prefix + "1"]["points"] == 2
        assert (
            next(r for r in lift(db, None, None) if r["experiment"] == prefix)[
                "incremental_cvr"
            ]
            == 1
        )
        db.rollback()
    e.dispose()


def test_expired_lists_and_training():
    from aislerank.commerce.auction import attribution
    from aislerank.data.shared import connect, migrate
    from aislerank.evaluation.joint import logged
    from aislerank.schemas.catalog import Product
    from sqlalchemy import text

    e = connect(os.environ["TEST_PILOT_DSN"])
    migrate(e)
    with e.connect() as db:
        key = uuid4().hex
        args = {"k": key}
        p = Product(
            product_id="item", title="Guitar", source={"dataset": "s", "record_id": "1"}
        )
        db.execute(
            text("""insert into rank_activity(id,visitor,item,kind,ts,request,position,received,catalog,source,line,origin)
        select :k||kind,:k,'item',kind,extract(epoch from now())::bigint-100000,:k,1,extract(epoch from now())::bigint-100000,:k,'s','1','live' from unnest(array['impression','click']) kind"""),
            args,
        )
        db.execute(
            text(
                "insert into attributed_orders values(:k,:k,1,now()-interval '99940 seconds',200)"
            ),
            args,
        )
        db.execute(
            text("""insert into rank_activity(id,visitor,item,kind,ts,request,position,received,catalog,source,line,origin,dwell_ms)
        select :k||'view',visitor,item,'view',ts+4,request,position,received+4,catalog,source,line,origin,4000 from rank_activity where request=:k and kind='click'"""),
            args,
        )
        sample = next(logged(db, key, [p]))
        assert sample[2:4] == (1, 1) and sample[-2:] == (4, 200)
        db.execute(
            text("""insert into ad_delivery(request,visitor,campaign,position,clicked,charged,price,created)
        values(:k,:k,:k,1,now()-interval '100000 seconds',now()-interval '100000 seconds',3,now()-interval '100001 seconds')"""),
            args,
        )
        assert (
            next(r for r in attribution(db, None, None) if r["campaign"] == key)[
                "last_cents"
            ]
            == 200
        )
        db.rollback()
    e.dispose()

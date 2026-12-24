"""Run sponsored listings on catalog results and restore their delivery ledger."""

import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from uuid import uuid4

import pgserver
from aislerank.commerce.ads import Campaign, mix, settle
from aislerank.data.shared import connect, migrate
from aislerank.retrieval.relations import classify
from aislerank.schemas.catalog import SearchRequest
from sqlalchemy import text
from validation.platform_checks import database
from validation.search import service


def listing(engine, rank, query, billing):
    req = SearchRequest(query=query, top_k=10)
    page = rank.search_products(req)
    product = page.items[-1]
    actor, visitor, request = (uuid4().hex for _ in range(3))
    tag = classify(product.title.casefold())
    category = tag.accessory or tag.family or product.source.dataset
    target = Campaign(
        name="catalog",
        product_id=product.product_id,
        keywords=[query],
        category=category,
        bid=9,
        daily=100,
        hourly=50,
        cap=1,
        billing=billing,
    )
    args = {
        "u": actor,
        "item": product.product_id,
        "target": target.model_dump_json(),
        "dataset": product.source.dataset,
        "line": product.source.record_id,
        "title": product.title,
        "brand": tag.brand,
        "category": category,
    }
    with engine.begin() as db:
        for statement in [
            "insert into shoppers(id,email,password,role) values(:u,:u,'fixture','advertiser')",
            "insert into campaigns values(:u,:u,'catalog','active',0,253402300799,100,50)",
            "insert into ad_groups values(:u,:u,cast(:target as jsonb),9,1)",
            "insert into creatives values(:u,:u,:item,:dataset,:line,:brand,:category,:title)",
        ]:
            db.execute(text(statement), args)

    def deliver(key):
        return mix(
            SimpleNamespace(engine=engine, cache=None),
            page,
            req,
            visitor,
            key,
            "auction",
            pricing="gsp",
        )

    shown = deliver(request)
    assert shown.items[2].ad_id == actor
    assert shown.items[2].product_id == product.product_id
    assert sorted(p.product_id for p in page.items) == sorted(
        p.product_id for p in shown.items
    )
    with engine.begin() as db:
        for kind in ("impression", "impression", "click", "click"):
            settle(
                db,
                {
                    "id": uuid4().hex,
                    "visitor": visitor,
                    "position": 3,
                    "request": request,
                    "kind": kind,
                },
            )
            charged = db.scalar(
                text("select charged is not null from ad_delivery where request=:key"),
                {"key": request},
            )
            assert charged == (billing == "ocpm" or kind == "click")
    assert deliver(uuid4().hex) is page
    with engine.begin() as db:
        db.execute(text("update campaigns set status='paused' where id=:u"), args)
    return {
        "query": query,
        "product": product.product_id,
        "creative": actor,
        "request": request,
        "billing": billing,
    }


def ledger(engine):
    with engine.connect() as db:
        return db.execute(
            text(
                "select request,ad_id,position,billing,price,seen,clicked,charged from ad_delivery order by request"
            )
        ).all()


def run(folder):
    rank = service(folder, "indexed")
    binaries = Path(pgserver.__file__).parent / "pginstall/bin"
    with database() as source, TemporaryDirectory() as tmp:
        engine = connect(source)
        try:
            migrate(engine)
            rows = [
                listing(engine, rank, q, b)
                for q in ("guitar", "shampoo", "coffee maker")
                for b in ("cpc", "ocpm")
            ]
            original = ledger(engine)
            assert len(original) == len(rows)
            archive = Path(tmp) / "ledger.dump"
            subprocess.run(
                [
                    binaries / "pg_dump",
                    "-Fc",
                    "--no-owner",
                    "-d",
                    source,
                    "-f",
                    archive,
                ],
                check=True,
            )
        finally:
            engine.dispose()
        with database() as target:
            subprocess.run(
                [binaries / "pg_restore", "-e", "--no-owner", "-d", target, archive],
                check=True,
            )
            restored = connect(target)
            try:
                assert ledger(restored) == original
            finally:
                restored.dispose()
        (folder / "commerce.json").write_text(
            json.dumps({"deliveries": rows, "restored": len(original)}, indent=2)
        )

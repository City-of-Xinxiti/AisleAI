"""Fixed independent probes, source recovery and pooled human review preparation."""

import json
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path
from time import perf_counter

import numpy as np
from aislerank.config import Settings
from aislerank.evaluation import blind
from aislerank.evaluation.funnel import capture
from aislerank.evaluation.metrics import ndcg_at_k
from aislerank.retrieval.query import accepts, parse
from aislerank.schemas.catalog import SearchRequest
from aislerank.services.products import ProductService

BASE = Path("data/processed/stage5/full.db")
MATCH = Path("data/processed/stage6/matching")
SAMPLE = Path("data/processed/search_sample")
ENCODERS = Path(".tools/validation/encoders")
CASES = [
    "吉他|木吉他|吉他弦|吉他支架|芬达吉他|麦克风|麦克风线|吉他拨片|无线麦克风|蓝牙耳机|麦克风必须无线|麦克风不要无线|电吉他|雅马哈吉他|话筒支架|降噪耳机|入耳式耳机|吉他背带|初学者吉他|麦克风必须无线不要白色",
    "咖啡机|咖啡滤纸|冰箱|制冰机|洗衣机|冰箱滤芯|烤箱架|洗碗机|烘干机|洗衣机排水泵|不锈钢咖啡机|白色冰箱|烤箱加热管|冰箱配件|洗衣机配件|咖啡机配件|意式咖啡机|黑色咖啡机|便携制冰机|冰柜",
    "洗面奶|口红|化妆刷|香水|洗发水|护发素|假发|伤口清洗剂|敏感肌洗面奶|保湿洗面奶|温和洗面奶|无香洗发水|黑色假发|红色口红|干性皮肤洗面奶|油性皮肤洗面奶|无香护发素|便携化妆刷|白色化妆刷|洗面奶不要红色",
    "guitar strings|guitar tuner|microphone cable|guitar stand|Fender guitar|acoustic guitar|guitar picks|guitar case|electric guitar|guitar capo|Shure SM58 microphone|noise cancelling headphones|microphone without bluetooth|headphones must be wireless|sustain pedal|digital piano|microphone stand|drum sticks|bass guitar|guitar amplifier",
    "coffee maker|coffee filters|reusable coffee filter|washer door seal|oven rack|water filter|refrigerator shelf|espresso machine|dishwasher parts|dryer belt|ice maker|stainless steel oven|Keurig coffee maker|washer drain pump|dishwasher rack|air conditioner|freezer basket|dryer vent|refrigerator filter|coffee replacement",
    "lipstick|moisturizing cleanser|makeup brush|waterproof mascara|shampoo|hair conditioner|sensitive skin cleanser|perfume|nail polish|hair extensions|facial cleanser|foundation brush|fragrance free shampoo|wig|body wash|sunscreen|red lipstick|face wash|eyeliner|beard oil",
]


def probes():
    return [q for group in CASES for q in group.split("|")]


def service(folder, name):
    if name in ("tfidf", "bm25", "hybrid", "rrf", "rules"):
        cfg = {
            "engine": name if name not in ("rrf", "rules") else "hybrid",
            "catalog_paths": sorted(SAMPLE.glob("meta_*.jsonl")),
            "candidate_policy": name if name in ("rrf", "rules") else "legacy",
        }
    else:
        cfg = {"engine": "indexed", "index_path": BASE}
        if name == "matching":
            cfg.update(matching_root=MATCH)
        if name == "dense":
            cfg.update(
                vector_root=folder / "vectors",
                encoder_root=ENCODERS,
                deep_probes=True,
                semantic_timeout_ms=3000,
            )
    s = ProductService(
        Settings(_env_file=None, feedback_db=folder / "search.db", **cfg)
    )
    s._ensure_loaded()
    return s


def run(folder, dense=False):
    names = (
        ["dense"]
        if dense
        else ["tfidf", "bm25", "hybrid", "rrf", "rules", "indexed", "matching"]
    )
    queries = probes()
    assert len(set(queries)) == 120
    for name in names:
        s = service(folder, name)
        timings = []
        stages = Counter()
        excluded = Counter()
        rows = []
        errors = []
        for i, q in enumerate(queries):
            intent = parse(q)
            opts = {"max_price": 100, "currency": "USD"} if i % 5 == 0 else {}
            req = SearchRequest(query=q, **opts)
            start = perf_counter()
            reply = s.search_products(req)
            timings.append(1000 * (perf_counter() - start))
            if reply.strategy.endswith(".fallback"):
                errors.append([q, "fallback"])
            keys = [blind.item_key(p.model_dump()) for p in reply.items]
            if len(keys) != len(set(keys)):
                errors.append([q, "duplicate"])
            for p in reply.items:
                if not accepts(p, intent) or (
                    opts and (p.currency != "USD" or p.price is None or p.price > 100)
                ):
                    errors.append([q, p.product_id, "constraint"])
            with capture() as trace:
                s.search_products(req)
            stages.update({r["stage"]: r["count"] for r in trace["stages"]})
            excluded.update(trace["excluded"].values())
            rows.append(
                {
                    "q": q,
                    "filters": opts,
                    "items": keys,
                    "ms": timings[-1],
                    "stages": [
                        {k: r[k] for k in ("stage", "count", "ms")}
                        for r in trace["stages"]
                    ],
                }
            )
        result = {
            "catalog": s._catalog_id,
            "queries": len(rows),
            "zero": sum(not r["items"] for r in rows),
            "p95_ms": float(np.percentile(timings, 95)),
            "errors": errors,
            "stages": stages,
            "excluded": excluded,
        }
        if name in ("matching", "dense", "indexed"):
            result["title_proxy"] = title_proxy(s)
        print(name, result, flush=True)
        (folder / f"{name}.json").write_text(
            json.dumps({"result": result, "rows": rows}, ensure_ascii=False)
        )
        del s
    if not dense:
        # Preserve previous grades and exclude previously pooled queries from this batch.
        old = Path("data/processed/stage6/queries.jsonl")
        used = {parse(json.loads(r)["q"]) for r in old.read_text().splitlines()}
        path = folder / "queries.jsonl"
        rows = []
        for q in queries:
            intent = parse(q)
            if intent not in used:
                used.add(intent)
                rows.append(json.dumps({"q": q, "split": "test"}, ensure_ascii=False))
        path.write_text("\n".join(rows) + "\n")
        review = folder / "review"
        if (review / "pool.jsonl").exists():
            prepared = [
                json.loads(r)["q"]
                for r in (review / "runs.jsonl").read_text().splitlines()
            ]
            if (
                prepared != [json.loads(r)["q"] for r in rows]
                or blind.read_catalog(review) != result["catalog"]
            ):
                raise ValueError(
                    "Archive the previous review pool before changing queries or catalog"
                )
        else:
            blind.prepare(review, BASE, MATCH, path)
        print("new review tasks", len(blind.queue(review)))
    if any(
        json.loads((folder / f"{n}.json").read_text())["result"]["errors"]
        for n in names
    ):
        raise ValueError("Search constraints or fallback")


def title_proxy(s):
    hits = []
    with closing(sqlite3.connect(BASE.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        titles = db.execute(
            "select parent,title from docs where id>24000 and id%3943=1 order by id"
        ).fetchall()
    for pid, title in titles:
        q = " ".join(title.split()[:5])
        try:
            parse(q)
        except ValueError:
            continue
        ids = []
        for page in [1, 2]:
            r = s.search_products(SearchRequest(query=q, top_k=50, page=page))
            if r.strategy.endswith(".fallback"):
                raise ValueError("Unexpected fallback")
            ids.extend(p.product_id for p in r.items)
            if not r.has_more:
                break
        hits.append([pid in ids[:10], pid in ids, ndcg_at_k(ids, {pid: 1})])
    return {
        "n": len(hits),
        "recall10": float(np.mean([i[0] for i in hits])),
        "recall100": float(np.mean([i[1] for i in hits])),
        "ndcg10": float(np.mean([i[2] for i in hits])),
    }


def dense_sync(folder):
    from aislerank.data.incremental import pin, publish
    from aislerank.data.vector_build import checksum
    from aislerank.retrieval.catalog_vectors import Channel

    replicas = folder / "replicas"
    vectors = folder / "vectors"
    deps = {"vector_root": vectors, "encoder_root": ENCODERS}
    with closing(sqlite3.connect(BASE.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        base, n = db.execute("select catalog,records from manifest").fetchone()
        first, second, last = [
            json.loads(
                db.execute("select body from payload where id=?", (i,)).fetchone()[0]
            )
            for i in (1, 2, n)
        ]
    if not (replicas / "active.json").exists():
        publish(replicas, base=BASE, **deps)
    original = json.loads((replicas / "active.json").read_text())
    if original["catalog"] != base:
        previous = json.loads((replicas / "previous.json").read_text())
        if previous["catalog"] != base:
            raise ValueError("Unrecognized validation snapshot")
        original = publish(replicas, rollback=True)
    second["title"] = "Blue electric guitar with strap and case"
    added = dict(
        first,
        product_id="validation-new",
        title="Acoustic guitar travel bag",
        source=dict(first["source"], record_id="1000000000"),
    )
    batch = folder / "batch.jsonl"
    records = []
    for op, p in [("delete", first), ("upsert", second), ("upsert", added)]:
        records.append(
            {
                "base": base,
                "dataset": p["source"]["dataset"],
                "record_id": p["source"]["record_id"],
                "op": op,
                "product": p,
            }
        )
    batch.write_text("".join(json.dumps(r) + "\n" for r in records))
    report = {}
    change = publish(replicas, changes=batch, **deps)
    try:
        current = change["catalog"]
        assert current != base and checksum(pin(replicas, 1)) == checksum(
            pin(replicas, 0)
        )
        with closing(sqlite3.connect(pin(replicas, 0))) as db:
            assert db.execute(
                "select title from docs where id in (1,2,?) order by id", (n,)
            ).fetchall() == [(p["title"],) for p in [last, second, added]]
        for name in ("bge-small-en-v1.5", "multilingual"):
            channel = Channel(vectors, ENCODERS / name, current, n)
            ref = channel.model.encode([p["title"] for p in [last, second, added]])
            sim = [
                float(channel.index.reconstruct(i) @ row)
                for i, row in zip((0, 1, n - 1), ref, strict=True)
            ]
            files = [
                set(
                    json.loads((vectors / k / name / "manifest.json").read_text())[
                        "shards"
                    ]
                )
                for k in (base, current)
            ]
            report[name] = {
                "reused": len(files[0] & files[1]),
                "shards": len(files[0]),
                "cosines": sim,
            }
            assert min(sim) > 0.95 and len(files[0] - files[1]) == 2
            del channel
    finally:
        restored = publish(replicas, rollback=True)
        assert restored == original
    (folder / "sync.json").write_text(
        json.dumps(
            {
                "before": base,
                "changed": current,
                "restored": restored["catalog"],
                "models": report,
            },
            indent=2,
        )
    )


def vector_recall(folder):
    import faiss
    from aislerank.evaluation.catalog_live import QUERIES
    from aislerank.retrieval.catalog_vectors import Channel, probe_count

    catalog = json.loads((folder / "replicas/active.json").read_text())["catalog"]
    queries = [
        q for q in probes() if parse(q).query not in {parse(b).query for b in QUERIES}
    ]
    report = {}
    faiss.omp_set_num_threads(1)
    for name in ["bge-small-en-v1.5", "multilingual"]:
        root = folder / "vectors" / catalog / name
        manifest = json.loads((root / "manifest.json").read_text())
        channel = Channel(
            folder / "vectors", ENCODERS / name, catalog, manifest["count"]
        )
        exact = faiss.IndexFlatIP(384)
        for f in manifest["shards"]:
            exact.add(np.load(root / f))
        sims = []
        for q in queries:
            v, _ = channel.search(parse(q).query if channel.model.cls else q)
            v = v.reshape(1, -1)
            expected = set(exact.search(v, 100)[1][0])
            n = probe_count(
                parse(q).query if channel.model.cls else q, channel.index.nprobe
            )
            found = channel.index.search(
                v, 100, params=faiss.SearchParametersIVF(nprobe=int(n))
            )[1][0]
            sims.append(len(expected.intersection(found)) / 100)
        report[name] = {
            "queries": len(sims),
            "mean": float(np.mean(sims)),
            "minimum": min(sims),
        }
        del channel, exact
    (folder / "vector-recall.json").write_text(json.dumps(report))

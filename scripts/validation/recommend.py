"""Chronological next-parent replay over all local reviews. No future popularity features."""

import json
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from functools import lru_cache
from itertools import combinations
from math import log2
from types import SimpleNamespace

import duckdb
import numpy as np
from aislerank.data.index import populate_neighbors
from aislerank.recommendation.diverse import diversify
from aislerank.recommendation.segments import candidates
from sklearn.feature_extraction.text import TfidfVectorizer
from validation.search import BASE, ENCODERS


def evaluate(seq, target, words):
    pos = seq.index(target) + 1 if target in seq else 101
    pairs = list(combinations(seq[:10], 2))
    diversity = (
        np.mean(
            [
                1 - len(words(a) & words(b)) / max(1, len(words(a) | words(b)))
                for a, b in pairs
            ]
        )
        if pairs
        else 0
    )
    return [
        pos <= 10,
        pos <= 100,
        1 / log2(pos + 1) if pos <= 10 else 0,
        float(diversity),
    ]


def summarize(data):
    return {
        group: dict(
            users=len(values),
            **dict(
                zip(
                    ("hit10", "recall100", "ndcg10", "diversity"),
                    np.mean(values, axis=0).tolist(),
                    strict=True,
                )
            ),
        )
        for group, values in data.items()
    }


def run(folder, dense=False):
    with closing(
        sqlite3.connect(BASE.resolve().as_uri() + "?mode=ro", uri=True)
    ) as catalog:
        version, count = catalog.execute(
            "select catalog,records from manifest"
        ).fetchone()
        mapping = {}
        for i, k, title in catalog.execute(
            "select id,parent,title from docs order by id"
        ):
            mapping.setdefault(k, (i, title))
    keys = list(mapping)
    indices = {k: i for i, k in enumerate(keys)}

    @lru_cache(32768)
    def words(k):
        return set(mapping[k][1].casefold().split())

    if dense:
        import lightgbm as lgb
        from aislerank.retrieval.catalog_vectors import Channel

        ch = Channel(folder / "vectors", ENCODERS / "bge-small-en-v1.5", version, count)
        with closing(sqlite3.connect(BASE)) as catalog:
            parents = dict(catalog.execute("select id,parent from docs"))

        @lru_cache(15000)
        def similar(pid):
            return [parents[i] for i, _ in ch.neighbors(mapping[pid][0], 40)]
    else:
        titles = TfidfVectorizer(
            min_df=2, max_df=0.01, sublinear_tf=True, dtype=np.float32
        ).fit_transform(mapping[k][1] for k in keys)
        inverted = titles.T.tocsr()

        @lru_cache(15000)
        def similar(pid):
            r = titles[indices[pid]] @ inverted
            best = np.lexsort((r.indices, -r.data))[:101]
            return [keys[r.indices[j]] for j in best if keys[r.indices[j]] != pid][:100]

    model = None
    with duckdb.connect(config={"threads": 3, "memory_limit": "1800MB"}) as db:
        db.execute("create table catalog as select unnest(?) item", [keys])
        db.execute("""create table actions as select user_id,parent_asin item,min(timestamp) t
         from read_json('data/raw/amazon_reviews_2023/reviews/*.jsonl',format='newline_delimited',
         columns={user_id:'VARCHAR',parent_asin:'VARCHAR',timestamp:'BIGINT',rating:'DOUBLE'})
         semi join catalog on parent_asin=catalog.item
         where rating>=4 and user_id is not null and timestamp is not null group by 1,2""")
        cuts = db.execute(
            "select quantile_disc(t,[.7,.8,.9,1.0]) from actions"
        ).fetchone()[0]
        cuts[-1] += 1
        result = {
            "catalog": version,
            "items": len(keys),
            "actions": db.execute("select count(*) from actions").fetchone()[0],
            "cuts": cuts,
        }
        for phase, cut, end in zip(
            ["train", "dev", "test"], cuts[:-1], cuts[1:], strict=True
        ):
            if phase == "train" and not dense:
                continue
            db.execute(
                "create or replace temp table logs as select user_id,item,t ts,5 rating from actions where t<?",
                [cut],
            )
            db.execute("drop table if exists positive")
            db.execute("drop table if exists counts")
            with closing(sqlite3.connect(":memory:")) as graph:
                graph.execute("create table neighbors(seed,item,weight)")
                populate_neighbors(graph, db)
                edges = defaultdict(list)
                for a, b, w in graph.execute("select * from neighbors"):
                    edges[a].append((b, w))
            popular = dict(
                db.execute(
                    "select item,count(*) n from logs group by item order by n desc,item"
                ).fetchall()
            )
            users = db.execute(
                """select list(item order by t desc,item) filter(t<?) history,
                first(item order by t,item) filter(t>=?) target from actions where t<?
                group by user_id having min(t)<? and max(t)>=? order by md5(user_id) limit 5000""",
                [cut, cut, end, cut, cut],
            ).fetchall()
            print(phase, len(users), flush=True)
            stats = defaultdict(lambda: defaultdict(list))
            coverage = defaultdict(set)
            sample = []
            labels = []
            for history, target in users:
                seen = set(history)
                group = (
                    "new"
                    if target not in popular
                    else "tail"
                    if popular[target] <= 5
                    else "head"
                )
                pool, x, graph = candidates(
                    history[:20],
                    lambda a, edges=edges: edges.get(a, ()),
                    similar,
                    popular,
                )
                if phase == "train":
                    if target in pool:
                        sample.extend(x)
                        labels.extend(k == target for k in pool)
                    continue
                raw, features = pool, x
                pool = [k for k in pool if k not in seen]

                def order(values, pool=pool, popular=popular):
                    return sorted(
                        pool,
                        key=lambda pid: (
                            -values.get(pid, 0),
                            -popular.get(pid, 0),
                            pid,
                        ),
                    )[:100]

                content = Counter()
                for j, seed in enumerate(history[:6]):
                    for i, k in enumerate(similar(seed)):
                        content[k] += 1 / ((1 + i) * (1 + j))
                base = order(graph)
                text = order(content)
                fusion = Counter()
                for rank in (base, text):
                    for i, k in enumerate(rank):
                        fusion[k] += 1 / (10 + i)
                hybrid = order(fusion)
                # Reserve two slots for strong low-frequency title neighbors.
                explore = [
                    k
                    for k in text
                    if k in content and popular.get(k, 0) <= 5 and k not in hybrid[:8]
                ][:2]
                cold = list(dict.fromkeys(hybrid[:8] + explore + hybrid[8:]))[:100]
                ranks = {
                    "popular": order({}),
                    "itemcf": base,
                    "content": text,
                    "hybrid": hybrid,
                    "cold": cold,
                }
                if dense:
                    assert model is not None
                    ranks["lightgbm"] = order(
                        dict(
                            zip(
                                raw,
                                model.predict(np.array(features), num_threads=1),
                                strict=True,
                            )
                        )
                    )
                    ranks["segmented"] = (
                        ranks["lightgbm"] if 2 <= len(history) <= 5 else hybrid
                    )
                    original = ranks["segmented"]
                    cards = [
                        SimpleNamespace(product_id=key, title=mapping[key][1])
                        for key in original
                    ]
                    top = diversify(cards, 10, 0.3, "segmented")
                    ranks["mmr"] = list(
                        dict.fromkeys([p.product_id for p in top] + original)
                    )
                for name, seq in ranks.items():
                    assert not seen.intersection(seq) and len(seq) == len(set(seq))
                    coverage[name].update(seq[:10])
                    values = evaluate(seq, target, words)
                    for segment in [
                        "all",
                        group,
                        "single"
                        if len(history) == 1
                        else "short"
                        if len(history) <= 5
                        else "long",
                    ]:
                        stats[name][segment].append(values)
            if phase == "train":
                if not sample:
                    raise ValueError("No positive training groups")
                model = lgb.train(
                    {
                        "objective": "binary",
                        "num_leaves": 12,
                        "min_data_in_leaf": 100,
                        "num_threads": 2,
                        "learning_rate": 0.06,
                        "seed": 42,
                        "verbosity": -1,
                    },
                    lgb.Dataset(
                        np.asarray(sample, dtype=np.float32),
                        label=np.array(labels, dtype=int),
                    ),
                    num_boost_round=75,
                )
                result["train"] = {"pairs": len(sample), "positives": sum(labels)}
            else:
                result[phase] = {
                    n: dict(
                        coverage=len(coverage[n]) / len(keys), **summarize(stats[n])
                    )
                    for n in stats
                }
                print(
                    {n: v["all"]["hit10"] for n, v in result[phase].items()}, flush=True
                )
    (folder / ("segments.json" if dense else "recommend.json")).write_text(
        json.dumps(result, indent=2)
    )

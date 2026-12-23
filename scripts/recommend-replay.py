"""Chronological review replay over the current search sample."""

import json
from itertools import combinations
from pathlib import Path
from statistics import mean

from aislerank.evaluation.recommend import score, split
from aislerank.recommendation.diverse import diversify
from aislerank.recommendation.recommender import Recommender

root = Path("data/processed/search_sample")
ids = {
    json.loads(line)["parent_asin"]
    for f in root.glob("meta*.jsonl")
    for line in f.open()
}
with (root / "events.jsonl").open("w") as output:
    for path in sorted(Path("data/raw/amazon_reviews_2023/reviews").glob("*.jsonl")):
        with path.open() as source:
            for line in source:
                row = json.loads(line)
                if row["parent_asin"] in ids and row["rating"] >= 4:
                    output.write(
                        json.dumps(
                            {
                                "product_id": row["parent_asin"],
                                "user_id": row["user_id"],
                                "rating": row["rating"],
                                "timestamp": row["timestamp"],
                            }
                        )
                        + "\n"
                    )
catalog, train, history, targets, cutoff = split(root)
model = Recommender(catalog, train)
targets = dict(sorted(targets.items())[:500])
words = {k: set(p.title.lower().split()) for k, p in model.catalog.items()}
report = {"cutoff": cutoff, "training": len(train), "items": len(model.ids)}
for mode in ("itemcf", "hybrid", "multi_interest", "mmr"):
    predictions = {}
    for user in targets:
        recent = list(reversed(history[user]))
        rows = model.recommend(
            user,
            40 if mode == "mmr" else 10,
            recent,
            "hybrid" if mode == "mmr" else mode,
        )
        if mode == "mmr":
            rows = [
                p.product_id
                for p in diversify([model.catalog[k] for k in rows], 10, 0.3, "hybrid")
            ]
        predictions[user] = rows
    diversity = mean(
        1 - len(words[a] & words[b]) / len(words[a] | words[b])
        for row in predictions.values()
        for a, b in combinations(row, 2)
    )
    report[mode] = dict(
        **score(predictions, targets),
        coverage=len(set().union(*predictions.values())) / len(model.ids),
        diversity=diversity,
    )
(root / "replay.json").write_text(json.dumps(report, indent=2))
print(report)

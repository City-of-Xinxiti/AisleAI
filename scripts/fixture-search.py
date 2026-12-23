"""Small, explicit engineering labels for channel and accessory regression."""

import json
from pathlib import Path

from aislerank.config import Settings
from aislerank.evaluation.compare_budget import evaluate

root = Path("data/processed/fixture")
root.mkdir(exist_ok=True, parents=True)
path = root / "items.jsonl"
titles = [
    "Acoustic guitar",
    "Guitar strings for acoustic guitar",
    "Guitar stand",
    "Wireless microphone",
    "Microphone cable",
    "Microphone stand",
    "Coffee maker",
    "Coffee filter for coffee maker",
    "Replacement carafe compatible with AB123",
]
path.write_text(
    "".join(
        json.dumps({"parent_asin": str(i), "title": t}) + "\n"
        for i, t in enumerate(titles)
    )
)
labels = [
    ("guitar", 0, "dev"),
    ("guitar strings", 1, "dev"),
    ("guitar stand", 2, "dev"),
    ("microphone", 3, "holdout"),
    ("microphone cable", 4, "holdout"),
    ("microphone stand", 5, "holdout"),
    ("coffee maker", 6, "holdout"),
    ("coffee filter", 7, "holdout"),
]
rows = [
    {
        "query": q,
        "split": split,
        "grades": {str(i): 3},
        "accessories": ["4", "5", "7"] if i in (3, 6) else [],
        "part": i in (4, 5, 7),
    }
    for q, i, split in labels
]
report = evaluate(
    Settings(catalog_path=path, candidate_budget=3, feedback_db=root / "local.db"),
    rows,
    root,
)
expected = {
    ("fits", "ab123", "8"),
    ("accessory", "microphone cable", "4"),
    ("accessory", "microphone stand", "5"),
    ("accessory", "coffee filter", "7"),
}
predicted = {
    (r["kind"], r["key"], r["product"])
    for line in (root / "edges.jsonl").read_text().splitlines()
    if (r := json.loads(line))["kind"] in {"fits", "replacement", "accessory"}
    and int(r["product"]) >= 3
}
report["relation_f1"] = 2 * len(expected & predicted) / (len(expected) + len(predicted))
(root / "fixture.json").write_text(json.dumps(report, indent=2))
for policy in ("lexical", "rrf", "equal", "rules", "learned"):
    if (
        report[policy]["part_recall10"] != 1
        or report[policy]["accessory_intrusion"] != 0
        or report["relation_f1"] < 1
    ):
        raise ValueError(report)
print(report)

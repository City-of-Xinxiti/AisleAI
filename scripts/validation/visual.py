"""Sample original category photos and measure CLIP review decisions."""

import json
import re
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

from aislepilot.catalog_quality import CATEGORIES, RAW
from aislepilot.evaluation import visual_index
from aislepilot.evaluation.capture import load


def run(folder):
    root = folder / "visual"
    root.mkdir(exist_ok=True)
    visual_index.ROOT = root
    visual_index.DB = root / "audit.db"
    visual_index.MODEL = Path(".tools/validation/encoders/clip-vit-base-patch32")
    annotations = Path(visual_index.__file__).with_name("visual_labels.jsonl")
    labels = {r["url"]: r for r in load(annotations)}
    targets = {k.encode() for k in labels}
    counts = Counter()
    photos = {}
    categories = {
        k: re.compile(r"\b(?:" + v + r")\b", re.IGNORECASE)
        for k, v in CATEGORIES.items()
    }
    for path in sorted(RAW.glob("meta_*.jsonl")):
        with path.open("rb") as rows:
            for row in rows:
                if min(counts[c] for c in categories) >= 5 and not any(
                    t in row for t in targets
                ):
                    continue
                product = json.loads(row)
                title = product.get("title") or ""
                url = (product.get("images") or [{}])[0].get("large") or ""
                if not url.startswith(visual_index.HOST) or url in photos or not title:
                    continue
                category = next(
                    (
                        k
                        for k, rx in categories.items()
                        if counts[k] < 5 and rx.search(title)
                    ),
                    None,
                )
                if not category and url not in labels:
                    continue
                if category:
                    counts[category] += 1
                photos[url] = {"title": title, "images": [{"large": url}]}
                targets.discard(url.encode())
    assert photos
    source = root / "sample.jsonl"
    source.write_text(json.dumps({"products": list(photos.values())}) + "\n")
    visual_index.audit(
        SimpleNamespace(
            paths=[source],
            cuda=False,
            scan=False,
            limit=len(photos),
            annotations=annotations,
        )
    )
    with closing(sqlite3.connect(visual_index.DB)) as db:
        indexed = {
            row[0] for row in db.execute("select distinct url from audit")
        } & photos.keys()
        decisions = Counter(
            row[0]
            for row in db.execute("select decision,url from decisions")
            if row[1] in indexed
        )
    report = {
        "sample": len(photos),
        "indexed": len(indexed),
        "decisions": decisions,
        "labeled": len(indexed & labels.keys()),
        "categories": counts,
    }
    (folder / "visual.json").write_text(json.dumps(report, indent=2))
    if not indexed:
        raise ValueError("No photos indexed")

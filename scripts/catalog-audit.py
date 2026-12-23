"""Stream Amazon metadata and write versioned quality counts and source examples."""

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

ROOT = Path("data/raw/amazon_reviews_2023/metadata")
CATEGORIES = {
    "Appliances": r"coffee maker|ice maker|dishwasher",
    "All_Beauty": r"shampoo|lipstick|cleanser",
    "Musical_Instruments": r"guitar|bass drum|microphone",
}


def scan(path, probes):
    digest = hashlib.sha256()
    seen = set()
    counts = Counter()
    examples = {}
    category = path.stem.removeprefix("meta_")
    with path.open("rb") as f:
        for n, line in enumerate(f, 1):
            digest.update(line)
            row = json.loads(line)
            counts["records"] += 1
            key = row.get("parent_asin")
            issues = []
            if key and key in seen:
                issues.append("duplicate_parent")
            seen.add(key)
            if row.get("price") in (None, ""):
                issues.append("missing_price")
            if not row.get("currency"):
                issues.append("missing_currency")
                if row.get("price") not in (None, "") and category in CATEGORIES:
                    issues.append("assumed_usd")
            title = row.get("title") or ""
            if not title:
                issues.append("missing_title")
            if any(
                k != category
                and re.search(r"\b(?:" + v + r")s?\b", title, re.IGNORECASE)
                for k, v in CATEGORIES.items()
            ):
                issues.append("review_category")
            urls = [
                i.get("hi_res") or i.get("large") or i.get("thumb")
                for i in row.get("images") or []
            ]
            url = next((u for u in urls if u), None)
            if not url:
                issues.append("missing_image")
            elif (
                probes > 0
                and urlsplit(url).hostname == "m.media-amazon.com"
                and url.startswith("https://")
            ):
                probes -= 1
                counts["probed"] += 1
                try:
                    with urlopen(url, timeout=4) as res:
                        if not res.headers.get_content_type().startswith(
                            "image/"
                        ) or not res.read(1):
                            issues.append("image_unavailable")
                except OSError:
                    issues.append("image_unavailable")
            for issue in issues:
                counts[issue] += 1
                if len(examples.setdefault(issue, [])) < 10:
                    examples[issue].append([n, key])
    return {
        "sha256": digest.hexdigest(),
        "counts": counts,
        "examples": examples,
        "rates": {
            k: v / (counts["probed"] if k == "image_unavailable" else counts["records"])
            for k, v in counts.items()
            if k not in ("records", "probed")
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--probe", type=int, default=0)
    parser.add_argument(
        "--output", type=Path, default=Path("data/processed/quality.json")
    )
    args = parser.parse_args()
    files = sorted(ROOT.glob("*.jsonl"))
    if not files:
        parser.error(str(ROOT))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(
        json.dumps({f.name: scan(f, args.probe) for f in files}, indent=2)
    )

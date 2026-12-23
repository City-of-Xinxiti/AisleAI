"""Portable search and dialogue regression gate for CI."""

import argparse
import json
import statistics
import tempfile
from collections import Counter
from pathlib import Path
from time import perf_counter

from aislepilot.evaluation.phase3 import probe
from aislepilot.evaluation.phase3 import tasks as state_tasks
from aislepilot.evaluation.tasks import tasks
from aislerank.config import Settings
from aislerank.schemas.catalog import SearchRequest
from aislerank.services.products import ProductService


def evaluate():
    rows = tasks()
    if len({r["id"] for r in rows}) != 500 or Counter(r["split"] for r in rows) != {
        "dev": 350,
        "holdout": 150,
    }:
        raise ValueError("Fixed suite")
    for r in rows:
        if not r["turns"] or not all(t["text"] and t["actions"] for t in r["turns"]):
            raise ValueError(r["id"])
    cases = list(state_tasks())
    failures = {r["id"]: issues for r in cases if (issues := probe(r))}
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "catalog.jsonl"
        path.write_text(
            "".join(
                json.dumps({"parent_asin": str(i), "title": t}) + "\n"
                for i, t in enumerate(
                    [
                        "Acoustic guitar",
                        "Guitar strings",
                        "Coffee maker",
                        "Coffee filter",
                        "Wireless microphone",
                        "Microphone stand",
                    ]
                )
            )
        )
        svc = ProductService(
            Settings(catalog_path=path, feedback_db=Path(d) / "events.db")
        )
        times = []
        for _ in range(8):
            for i, q in enumerate(
                ["吉他", "吉他弦", "咖啡机", "咖啡滤纸", "麦克风", "麦克风支架"]
            ):
                start = perf_counter()
                result = svc.search_products(SearchRequest(query=q))
                times.append((perf_counter() - start) * 1000)
                if [item.product_id for item in result.items] != [str(i)]:
                    failures[q] = [x.title for x in result.items]
    return {
        "fixed": len(rows),
        "state": len(cases),
        "failures": failures,
        "p95_ms": statistics.quantiles(times, n=100)[94],
    }


def gate(report, limits):
    if (
        report["state"] != limits["state"]
        or report["fixed"] != limits["fixed"]
        or report["failures"]
        or report["p95_ms"] > limits["p95_ms"]
    ):
        raise ValueError(report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = evaluate()
    if args.output:
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(report)
    limits = json.loads(Path(__file__).with_name("thresholds.json").read_text())
    gate(report, limits)
    for changed in [
        {"failures": {"example": ["unexpected item"]}},
        {"p95_ms": limits["p95_ms"] + 1},
    ]:
        try:
            gate({**report, **changed}, limits)
        except ValueError:
            continue
        raise RuntimeError("Regression was accepted")

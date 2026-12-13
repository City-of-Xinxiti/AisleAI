"""Copy a bounded real metadata subset for local search, without changing raw files."""

import argparse
import hashlib
import json
from itertools import islice
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--per-category", type=int, default=1000)
    parser.add_argument(
        "--output-dir", type=Path, default=ROOT / "data/processed/search_sample"
    )
    args = parser.parse_args()
    if args.per_category < 1:
        parser.error("--per-category must be positive")
    output = args.output_dir.resolve()
    raw = (ROOT / "data/raw").resolve()
    if output == raw or raw in output.parents:
        parser.error("output directory must be outside data/raw")
    sources = sorted((raw / "amazon_reviews_2023/metadata").glob("*.jsonl"))
    if not sources:
        parser.error("No local metadata JSONL files found; see data/README.md")
    output.mkdir(parents=True, exist_ok=True)
    manifest = {
        "purpose": "Real metadata subset for engineering verification, not relevance labels",
        "files": [],
    }
    source_info = json.loads(
        (ROOT / "data/manifests/amazon_reviews_2023.source.json").read_text(
            encoding="utf-8"
        )
    )
    manifest["dataset_revision"] = source_info["sha"]
    for source in sources:
        target = output / source.name
        digest = hashlib.sha256()
        count = 0
        with source.open("rb") as stream, target.open("wb") as destination:
            for line in islice(stream, args.per_category):
                destination.write(line)
                digest.update(line)
                count += 1
        manifest["files"].append(
            {
                "path": target.name,
                "source": str(source.relative_to(ROOT)),
                "lines": count,
                "sha256": digest.hexdigest(),
            }
        )
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "output": str(output),
                "files": len(sources),
                "records": sum(item["lines"] for item in manifest["files"]),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()

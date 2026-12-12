"""Download a small, traceable image sample from local Amazon product metadata."""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

import httpx

ROOT = Path(__file__).resolve().parents[1]
CATEGORIES = ("All_Beauty", "Appliances", "Musical_Instruments")
IMAGE_HOSTS = {"m.media-amazon.com", "images-na.ssl-images-amazon.com"}


def image_urls(record: dict) -> list[str]:
    images = [item for item in (record.get("images") or []) if isinstance(item, dict)]
    images.sort(key=lambda item: item.get("variant") != "MAIN")
    urls = []
    for image in images:
        for field in ("hi_res", "large", "thumb"):
            url = image.get(field)
            if not isinstance(url, str) or url in urls:
                continue
            try:
                parsed = urlsplit(url)
                port = parsed.port
            except ValueError:
                continue
            if (
                parsed.scheme == "https"
                and parsed.hostname in IMAGE_HOSTS
                and port in (None, 443)
                and not parsed.username
                and not parsed.password
                and parsed.path.startswith("/images/")
            ):
                urls.append(url)
    return urls


def image_extension(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    raise ValueError("Response is not a recognized JPEG, PNG, GIF, or WebP image")


def download(client: httpx.Client, url: str, max_bytes: int) -> bytes:
    # Redirects are deliberately not followed: requests stay on the image hosts.
    with client.stream("GET", url) as response:
        response.raise_for_status()
        content_length = response.headers.get("content-length", "")
        if content_length.isdigit() and int(content_length) > max_bytes:
            raise ValueError("Image exceeds the configured download limit")
        data = bytearray()
        for chunk in response.iter_bytes():
            data.extend(chunk)
            if len(data) > max_bytes:
                raise ValueError("Image exceeds the configured download limit")
    image_extension(data)
    return bytes(data)


def write_gallery(output: Path, records: list[dict]) -> None:
    cards = []
    for record in records:
        escape = html.escape
        cards.append(
            f'<article><div class="picture"><img src="{escape(record["local_path"])}" '
            f'alt="{escape(record["title"])}"></div>'
            f"<small>{escape(record['category'])}</small>"
            f"<h2>{escape(record['title'])}</h2>"
            f"<p>{escape(record['parent_asin'])} · {record['size_bytes']:,} bytes</p>"
            f'<a href="{escape(record["image_url"])}" target="_blank" '
            'rel="noopener noreferrer">查看原始图片 ↗</a></article>'
        )
    page = (
        """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Amazon 商品图片提取样本</title><style>
*{box-sizing:border-box}body{margin:0;padding:36px;background:#f7f9f6;color:#20342a;
font-family:'Segoe UI','Microsoft YaHei',sans-serif}header{margin:0 0 26px}
h1{font-size:26px;margin:0 0 12px}header p{color:#667369;font-size:13px}
main{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px}
article{background:white;border:1px solid #e1e7df;border-radius:12px;padding:14px}
.picture{height:180px;display:flex;align-items:center;justify-content:center;margin-bottom:14px}
img{width:100%;height:100%;object-fit:contain}small{font-size:10px;color:#758275}
h2{font-size:12px;line-height:1.6;height:38px;overflow:hidden;margin:8px 0}
article p{font-size:10px;color:#7b857b}a{font-size:11px;color:#22653e;text-decoration:none}
@media(max-width:700px){body{padding:16px}main{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style><header><h1>从数据集中提取的真实商品图片</h1>
<p>Amazon Reviews 2023 · 三个品类的小批量样本 · 保留原始商品名称、ID 与图片来源</p>
<p>图片来自历史数据集，不代表当前在售、库存或价格；此页面用于本地数据核验。</p>
</header><main>"""
        + "".join(cards)
        + "</main></html>"
    )
    (output / "index.html").write_text(page, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--per-category", type=int, default=4)
    parser.add_argument("--scan-limit", type=int, default=200)
    parser.add_argument("--timeout", type=float, default=15)
    parser.add_argument("--max-image-mb", type=int, default=10)
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "data/processed/amazon_reviews_2023/image_sample",
    )
    args = parser.parse_args()
    if min(args.per_category, args.scan_limit, args.timeout, args.max_image_mb) <= 0:
        parser.error("Counts, limits, and timeout must be positive")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    source_manifest = json.loads(
        (ROOT / "data/manifests/amazon_reviews_2023.json").read_text(
            encoding="utf-8-sig"
        )
    )
    records, failures, counts = [], [], {}
    with httpx.Client(timeout=args.timeout, follow_redirects=False) as client:
        for category in CATEGORIES:
            source = (
                ROOT / f"data/raw/amazon_reviews_2023/metadata/meta_{category}.jsonl"
            )
            counts[category] = 0
            with source.open(encoding="utf-8") as stream:
                for line_number, line in enumerate(stream, 1):
                    if (
                        counts[category] >= args.per_category
                        or line_number > args.scan_limit
                    ):
                        break
                    record = json.loads(line)
                    asin = record.get("parent_asin", "")
                    if not isinstance(asin, str) or not re.fullmatch(
                        r"[A-Za-z0-9_-]{1,80}", asin
                    ):
                        continue
                    for url in image_urls(record):
                        try:
                            data = download(
                                client, url, args.max_image_mb * 1024 * 1024
                            )
                        except (httpx.HTTPError, ValueError) as error:
                            failures.append(
                                {
                                    "category": category,
                                    "parent_asin": asin,
                                    "url": url,
                                    "error": str(error),
                                }
                            )
                            continue
                        digest = hashlib.sha256(data).hexdigest()
                        relative = (
                            Path("images")
                            / category
                            / f"{asin}_{digest[:12]}{image_extension(data)}"
                        )
                        path = output / relative
                        path.parent.mkdir(parents=True, exist_ok=True)
                        partial = path.with_suffix(path.suffix + ".part")
                        partial.write_bytes(data)
                        partial.replace(path)
                        records.append(
                            {
                                "parent_asin": asin,
                                "title": record.get("title", ""),
                                "category": category,
                                "image_url": url,
                                "local_path": relative.as_posix(),
                                "size_bytes": len(data),
                                "sha256": digest,
                                "metadata_line": line_number,
                                "metadata_file": source.relative_to(ROOT).as_posix(),
                            }
                        )
                        counts[category] += 1
                        print(
                            f"Downloaded {category}: {asin} ({len(data):,} bytes)",
                            flush=True,
                        )
                        break
    manifest = {
        "dataset": source_manifest["dataset"],
        "revision": source_manifest["revision"],
        "created_at_utc": datetime.now(UTC).isoformat(),
        "requested_per_category": args.per_category,
        "counts": counts,
        "total_bytes": sum(record["size_bytes"] for record in records),
        "records": records,
        "download_failures": failures,
    }
    (output / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    write_gallery(output, records)
    print(
        json.dumps(
            {
                "downloaded": len(records),
                "bytes": manifest["total_bytes"],
                "failed_requests": len(failures),
                "output": str(output),
            }
        )
    )
    return 0 if all(count == args.per_category for count in counts.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())

"""Export product records with original image URLs for on-demand browser loading."""

from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "data/processed/amazon_reviews_2023/image_sample"
CATEGORIES = {
    "All_Beauty": "美妆个护",
    "Appliances": "家电配件",
    "Musical_Instruments": "乐器音频",
}
ALIASES = {
    "B01CUPMQZE": "皮革 护理 保养 leather conditioner",
    "B076WQZGPM": "洁面 洗面奶 护肤 cleanser",
    "B000B658RI": "眼罩 eye patch",
    "B088FKY3VD": "眉贴 眉毛 化妆 eyebrow makeup",
    "B08Z743RRD": "制冰机 冰块 厨房 ice maker",
    "B097BQDGHJ": "鸡蛋 收纳 置物盒 冰箱 egg holder",
    "B00IN9AGAE": "烘干机 配件 dryer",
    "B0C7K98JZS": "洗碗机 配件 dishwasher",
    "B01M4HO6RK": "架子鼓 鼓组 打击乐 drum",
    "B00508JFE4": "功放 放大器 音频 amplifier",
    "B000S5JGMU": "吉他 木吉他 乐器 guitar",
    "B00B2HLWZW": "麦克风 话筒 无线 音频 microphone",
}


def within(base: Path, path: str) -> Path:
    resolved = (base / path).resolve()
    if not resolved.is_relative_to(base.resolve()):
        raise ValueError(f"Path escapes expected directory: {path}")
    return resolved


def main() -> None:
    manifest = json.loads((SAMPLE / "manifest.json").read_text(encoding="utf-8"))
    # Interleave source categories for browsing; this is not a recommendation rank.
    category_order = list(CATEGORIES)
    records = sorted(
        manifest["records"],
        key=lambda record: (
            record["metadata_line"],
            category_order.index(record["category"]),
        ),
    )
    metadata = {}
    for relative in {record["metadata_file"] for record in records}:
        wanted = {
            record["metadata_line"]
            for record in records
            if record["metadata_file"] == relative
        }
        path = within(ROOT / "data/raw", str(Path(relative).relative_to("data/raw")))
        with path.open(encoding="utf-8") as stream:
            for number, line in enumerate(stream, 1):
                if number in wanted:
                    metadata[(relative, number)] = json.loads(line)
                if number >= max(wanted):
                    break

    catalog = []
    for entry in records:
        record = metadata[(entry["metadata_file"], entry["metadata_line"])]
        asin = record["parent_asin"]
        if asin != entry["parent_asin"] or record["title"] != entry["title"]:
            raise ValueError("Image manifest and product metadata do not match")
        urls = {
            value
            for image in record.get("images", [])
            for key, value in image.items()
            if key in {"thumb", "large", "hi_res"}
        }
        if entry["image_url"] not in urls:
            raise ValueError(f"Image URL is not part of the product record: {asin}")
        details = record.get("details") or {}
        specs = [
            [str(key), str(value)]
            for key, value in details.items()
            if isinstance(value, (str, int, float))
        ][:6]
        raw_price = record.get("price")
        try:
            price = float(raw_price) if raw_price is not None else None
            if price is not None and (not math.isfinite(price) or price < 0):
                price = None
        except (TypeError, ValueError):
            price = None
        # A numeric price alone does not establish its currency.
        currency = record.get("currency")
        currency = currency if currency in {"USD", "CNY", "EUR", "GBP"} else None
        category = CATEGORIES[entry["category"]]
        description = "\n".join(
            str(value) for value in record.get("description", []) if value
        )
        features = "\n".join(
            str(value) for value in record.get("features", []) if value
        )
        store = record.get("store") or "未提供店铺"
        leaf_category = (
            record.get("categories") or [record.get("main_category") or category]
        )[-1]
        catalog.append(
            {
                "id": asin,
                "name": record["title"],
                "subtitle": f"店铺：{store}",
                "category": category,
                "price": price,
                "currency": currency,
                "image": entry["image_url"],
                "tags": [str(store), str(leaf_category)],
                "keywords": f"{ALIASES.get(asin, '')} {features} {record.get('main_category', '')}",
                "description": description
                or features
                or "原始记录未提供商品描述，可查看已知参数及数据来源。",
                "specs": specs,
                "source": {
                    "dataset": "Amazon Reviews 2023",
                    "revision": manifest["revision"],
                    "category": entry["category"],
                    "mainCategory": record.get("main_category"),
                    "imageUrl": entry["image_url"],
                    "imageSha256": entry["sha256"],
                    "metadataFile": entry["metadata_file"],
                    "metadataLine": entry["metadata_line"],
                },
            }
        )
    destination = ROOT / "frontend/src/data/amazon-products.json"
    destination.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "products": len(catalog),
                "images": len(catalog),
                "prices_present": sum(item["price"] is not None for item in catalog),
                "currencies_present": sum(
                    item["currency"] is not None for item in catalog
                ),
            }
        )
    )


if __name__ == "__main__":
    main()

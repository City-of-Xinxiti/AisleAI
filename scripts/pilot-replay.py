"""Exercise AgentLoop and real catalog tools with a deterministic model fixture."""

import argparse
import asyncio
import json
from pathlib import Path

from aislepilot.config import Settings
from aislepilot.evaluation.capture import capture
from aislepilot.evaluation.tasks import CATEGORIES, tasks
from aislepilot.schemas import catalog
from aislepilot.schemas.chat import ModelTurn
from aislerank.config import Settings as RankSettings
from aislerank.schemas.catalog import SearchRequest
from aislerank.services.products import ProductService


class LocalRank:
    def __init__(self, ci):
        self.service = ProductService(
            RankSettings(
                catalog_paths=[Path("data/processed/fixture/items.jsonl")]
                if ci
                else sorted(Path("data/processed/search_sample").glob("meta*.jsonl")),
                feedback_db=Path("data/processed/simulated.db"),
            )
        )
        self.service._ensure_loaded()
        self.fingerprint = self.service._catalog_id

    async def search_products(self, request):
        result = self.service.search_products(
            SearchRequest.model_validate(request.model_dump())
        )
        return catalog.SearchResponse.model_validate_json(result.model_dump_json())

    async def get_product(self, product_id, *, dataset, record_id):
        result = self.service.get_product(product_id, dataset, record_id)
        return catalog.ProductResponse.model_validate_json(result.model_dump_json())


class Fixture:
    async def structured(self, messages, schema):
        text = messages[-1].content
        if schema.__name__ == "Decision":
            query = next(
                (
                    en
                    for cn, en in sorted(CATEGORIES, key=lambda p: -len(p[0]))
                    if cn in text or en in text.lower()
                ),
                "",
            )
            return schema(
                action="search_products",
                brief=text,
                query=query,
                new_topic="换个话题" in text,
                different_products="换一批" in text,
            )
        if schema.__name__ == "NextStep":
            return schema(action="stop")
        data = json.loads(text)
        return schema(
            points=[
                {"index": item["index"], "field": "title", "reason": "可以先比较这款。"}
                for item in data["products"][:2]
            ]
        )

    async def generate(self, messages, tools):
        return ModelTurn(content="主要在什么场景使用？")


async def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--sample", action="store_true")
    parser.add_argument("--ci", action="store_true")
    args = parser.parse_args()
    rows = tasks()
    if args.sample:
        rows = rows[::7]
    rank = LocalRank(args.ci)
    for planner, clarification in [
        ("single", "hybrid"),
        ("rules", "hybrid"),
        ("beam", "hybrid"),
        ("single", "rules"),
        ("single", "gain"),
        ("single", "model"),
    ]:
        cfg = Settings(
            planner=planner, clarification=clarification, model_name="fixture-v1"
        )
        await capture(
            args.output / f"{planner}-{clarification}",
            rows,
            rank=rank,
            model=Fixture(),
            settings=cfg,
        )
        if args.ci:
            summary = json.loads(
                (
                    args.output / f"{planner}-{clarification}" / "summary.json"
                ).read_text()
            )
            limits = json.loads(Path(__file__).with_name("thresholds.json").read_text())
            if (
                summary["completed"] != limits["fixed"]
                or summary["tasks"]["all"]["passed"] < limits.get("pilot_fixture", 0)
                or any(r["error"] for r in summary["failures"])
            ):
                raise ValueError(summary["tasks"]["all"])
            break


if __name__ == "__main__":
    asyncio.run(run())

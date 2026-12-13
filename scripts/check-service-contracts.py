"""Check that independent Rank and Pilot packages publish identical catalog schemas."""

import json

from aislepilot.schemas import catalog as pilot
from aislerank.schemas import catalog as rank


def main() -> None:
    models = (
        "ProductSource",
        "ProductImage",
        "Product",
        "SearchOptions",
        "SearchGroup",
        "SearchRequest",
        "SearchQuery",
        "SearchResponse",
        "ProductResponse",
        "RecommendationRequest",
        "RecommendationResponse",
    )
    for name in models:
        left = json.dumps(getattr(rank, name).model_json_schema(), sort_keys=True)
        right = json.dumps(getattr(pilot, name).model_json_schema(), sort_keys=True)
        if left != right:
            raise SystemExit(
                f"Catalog contract mismatch: {name}. Update both packages together."
            )
    print(f"Catalog contract v0.3: {len(models)} model schemas match")


if __name__ == "__main__":
    main()

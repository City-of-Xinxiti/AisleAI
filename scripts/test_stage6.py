"""PostgreSQL interactions across independent Pilot workers."""

import asyncio
import hashlib
import os
from uuid import uuid4

import httpx
import pytest

pytestmark = pytest.mark.skipif(not os.getenv("TEST_PILOT_DSN"), reason="PostgreSQL")


def test_shared_tool_usage():
    from aislepilot.config import Settings
    from aislepilot.integrations.identity import correlation, principal
    from aislepilot.tools.access import Policy
    from aislerank.data.shared import connect, migrate
    from sqlalchemy import text

    dsn = os.environ["TEST_PILOT_DSN"]
    db = connect(dsn)
    migrate(db)
    user = uuid4().hex
    actor = hashlib.sha256(user.encode()).hexdigest()[:24]
    cfg = Settings(database_path=dsn, tool_quota_per_minute=2)

    async def batch(n):
        principal.set(user)
        correlation.set("trace")

        async def invoke():
            try:
                return await Policy(5, 5, settings=cfg).call(
                    "search_products",
                    {"q": "private"},
                    lambda: asyncio.sleep(0, result=True),
                )
            except httpx.DecodingError:
                return False

        return sum(await asyncio.gather(*(invoke() for _ in range(n))))

    try:
        assert asyncio.run(batch(8)) == 2
        with db.begin() as conn:
            records = list(
                conn.scalars(
                    text("select details from rank_audit where details->>'actor'=:a"),
                    {"a": actor},
                )
            )
            assert (
                len(records) == 8 and sum(x["status"] == "quota" for x in records) == 6
            )
            assert "private" not in str(records)
            conn.execute(
                text("update tool_quota set minute=minute-1 where actor=:a"),
                {"a": actor},
            )
        assert asyncio.run(batch(1)) == 1
    finally:
        with db.begin() as conn:
            conn.execute(text("delete from tool_quota where actor=:a"), {"a": actor})
            conn.execute(
                text("delete from rank_audit where details->>'actor'=:a"), {"a": actor}
            )
        db.dispose()

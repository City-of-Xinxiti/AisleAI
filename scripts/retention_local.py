"""Preview or expire local service data in explicitly selected stores."""

import argparse
import json
import sqlite3
import time
from contextlib import closing
from pathlib import Path


def sweep(
    path, apply=False, *, events=180, chats=90, preferences=180, receipts=7, traces=30
):
    now = int(time.time())
    totals = {}
    with (
        closing(
            sqlite3.connect(
                path.resolve().as_uri() + ("?mode=rw" if apply else "?mode=ro"),
                uri=True,
            )
        ) as db,
        db,
    ):
        db.execute("begin immediate" if apply else "begin")
        tables = {
            r[0]
            for r in db.execute("select name from sqlite_master where type='table'")
        }
        if "events" in tables:
            cutoff = now - events * 86400
            ids = "select id from events where ts<?"
            totals["events"] = sum(1 for _ in db.execute(ids, (cutoff,)))
            if apply:
                for t in ("event_trace", "event_context", "search_features", "events"):
                    if t in tables:
                        db.execute(f"delete from {t} where id in ({ids})", (cutoff,))
        if "chats" in tables:
            totals.update(chats=0, receipts=0, preferences=0, undated=0)
            for u, sid, raw in db.execute("select owner,sid,state from chats"):
                state = json.loads(raw)
                age = state.get("last_activity")
                if not age:
                    totals["undated"] += 1
                if age and age < now - chats * 86400:
                    totals["chats"] += 1
                    if apply:
                        db.execute(
                            "delete from chats where owner=? and sid=?", (u, sid)
                        )
                    continue
                old = state.get("receipts", {})
                fresh = {
                    k: v
                    for k, v in old.items()
                    if v.get("saved", 0) >= now - receipts * 86400
                }
                totals["receipts"] += len(old) - len(fresh)
                if apply and len(old) != len(fresh):
                    state["receipts"] = fresh
                    db.execute(
                        "update chats set state=? where owner=? and sid=?",
                        (json.dumps(state), u, sid),
                    )
            for u, raw in db.execute("select owner,records from preference_metadata"):
                old = json.loads(raw)
                keep = [
                    p
                    for p in old
                    if p.get("updated_at", 0) >= now - preferences * 86400
                    and (p.get("expires_at") or now + 1) > now
                ]
                totals["preferences"] += len(old) - len(keep)
                if apply and old != keep:
                    db.execute(
                        "update preference_metadata set records=? where owner=?",
                        (json.dumps(keep), u),
                    )
                    db.execute(
                        "update preferences set items=? where owner=?",
                        (json.dumps([p["text"] for p in keep]), u),
                    )
            cutoff = now - traces * 86400
            totals["checkpoints"] = db.execute(
                "select count(*) from checkpoints where saved<?", (cutoff,)
            ).fetchone()[0]
            if apply:
                db.execute("delete from checkpoints where saved<?", (cutoff,))
    return totals


def files(root, apply=False, days=30):
    cutoff = time.time() - days * 86400
    selected = [
        p
        for p in root.rglob("*")
        if p.name
        in {"traces.jsonl", "pending.jsonl", "flows.md", "safety.json", "safety.md"}
        and not p.is_symlink()
        and p.is_file()
        and p.stat().st_mtime < cutoff
    ]
    if apply:
        for p in selected:
            p.unlink()
    return len(selected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--database", type=Path, action="append", default=[])
    parser.add_argument("--reports", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    for path in args.database:
        print(path, sweep(path, args.apply))
    if args.reports:
        print("reports", files(args.reports, args.apply))

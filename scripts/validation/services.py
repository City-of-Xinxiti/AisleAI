"""Local gateway load, fallback and browser scenarios."""

import json
import os
import subprocess as sp
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import local
from uuid import uuid4

import httpx
import numpy as np
import psutil
from validation.platform_checks import ROOT, TOOLS, database, launch, ports, stop, wait
from validation.search import BASE, MATCH


def command(name, port):
    return [
        sys.executable,
        "-m",
        "uvicorn",
        name + ".main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
    ]


def launch_gateway(folder, stack, env, port):
    binary = (folder / "gateway").resolve()
    sp.run(
        ["go", "build", "-buildvcs=false", "-trimpath", "-o", binary, "./cmd/gateway"],
        cwd="gateway",
        env=dict(os.environ, CGO_ENABLED="0"),
        check=True,
    )
    gw = launch(stack, folder / "gateway.log", [binary], **env)
    wait(gw, port)
    return gw


def bench(api, processes, n, work):
    from aislerank.evaluation.catalog_live import QUERIES

    workers = local()

    def client():
        workers.api = clients.enter_context(
            httpx.Client(base_url=api.base_url, timeout=35, trust_env=False)
        )

    def run(i):
        start = time.perf_counter()
        try:
            response = workers.api.get(
                "/api/rank/v1/products/search",
                params={"q": QUERIES[i % len(QUERIES)], "user_id": f"load-{i}"},
            )
            if response.status_code != 200:
                status = str(response.status_code)
            else:
                data = response.json()
                status = (
                    "ok"
                    if data["items"] and response.headers.get("x-gateway-request-id")
                    else "invalid"
                )
        except httpx.HTTPError as exc:
            status = type(exc).__name__
        return status, 1000 * (time.perf_counter() - start)

    def cpu():
        return sum(p.cpu_times().user + p.cpu_times().system for p in processes)

    before = cpu()
    t = time.perf_counter()
    with ExitStack() as clients, ThreadPoolExecutor(n, initializer=client) as pool:
        rows = list(pool.map(run, range(work)))
    elapsed = time.perf_counter() - t
    ok = [v for s, v in rows if s == "ok"]
    return {
        "concurrency": n,
        "requests": work,
        "status": Counter(s for s, _ in rows),
        "success_qps": len(ok) / elapsed,
        "ms_p50_p95_p99": np.percentile(ok, [50, 95, 99]).tolist() if ok else None,
        "cpu_seconds_per_1k": (cpu() - before) * 1000 / work,
        "rss_mb_after": sum(p.memory_info().rss for p in processes) / 2**20,
    }


def load(folder, sustained=False):
    base, canary, edge = ports(3)
    url = lambda p: f"http://127.0.0.1:{p}"
    env = {
        "RANK_ENGINE": "indexed",
        "RANK_INDEX_PATH": str(BASE),
        "RANK_LOG_LEVEL": "ERROR",
        "GATEWAY_RANK_URL": url(base),
        "GATEWAY_RANK_CANDIDATE": url(canary),
        "GATEWAY_SEARCH_CANARY": "100",
        "GATEWAY_ADDR": f"127.0.0.1:{edge}",
    }
    with (
        ExitStack() as stack,
        TemporaryDirectory() as tmp,
        httpx.Client(
            base_url=url(edge),
            timeout=35,
            limits=httpx.Limits(max_keepalive_connections=100, max_connections=120),
            trust_env=False,
        ) as api,
    ):

        def rank(p, candidate=False):
            opts = dict(
                env, RANK_FEEDBACK_DB=str(Path(tmp) / f"{p}.db"), OMP_NUM_THREADS="1"
            )
            if candidate:
                opts["RANK_MATCHING_ROOT"] = str(MATCH)
            proc = launch(
                stack, folder / "load-rank.log", command("aislerank", p), **opts
            )
            wait(proc, p)
            api.get(url(p) + "/readyz").raise_for_status()
            return proc

        rank(base)
        alt = rank(canary, True)
        gw = launch_gateway(folder, stack, env, edge)

        def check():
            return (
                api.get("/api/rank/v1/products/search?q=guitar&user_id=validation")
                .raise_for_status()
                .json()["strategy"]
            )

        before = check()
        assert "-matching-" in before
        result = []
        started = time.perf_counter()
        while True:
            n = 50 if sustained else (1, 10, 50, 100)[len(result)]
            r = bench(
                api,
                [psutil.Process(p.pid) for p in [gw, alt]],
                n,
                1000 if sustained else max(150, 3 * n),
            )
            print(r, flush=True)
            result.append(r)
            elapsed = time.perf_counter() - started
            if not sustained and len(result) == 4:
                break
            if sustained and elapsed >= 300:
                break
        stop(alt)
        fallback = check()
        assert "-lexical-" in fallback
        t = time.perf_counter()
        rank(canary, True)
        assert check() == before
        (folder / ("soak.json" if sustained else "load.json")).write_text(
            json.dumps(
                {
                    "steps": result,
                    "elapsed": elapsed,
                    "original": before,
                    "fallback": fallback,
                    "recovered_seconds": time.perf_counter() - t,
                },
                indent=2,
            )
        )
        if any(r["status"]["ok"] != r["requests"] for r in result):
            raise ValueError("Load response errors")


def ollama(stack, folder):
    port = ports(1)[0]
    host = f"127.0.0.1:{port}"
    proc = launch(
        stack,
        folder / "local-model.log",
        [TOOLS / "validation/ollama/ollama", "serve"],
        OLLAMA_HOST=host,
        OLLAMA_MODELS=str(TOOLS / "validation/models"),
        OLLAMA_NO_CLOUD="1",
        OLLAMA_NUM_PARALLEL="1",
    )
    wait(proc, port)
    url = "http://" + host
    name = os.environ.get("VALIDATION_MODEL", "qwen3:0.6b")
    with httpx.Client(base_url=url, trust_env=False, timeout=120) as client:
        model = next(
            (
                m
                for m in client.get("/api/tags").raise_for_status().json()["models"]
                if m["name"] == name
            ),
            None,
        )
        if model is None:
            raise ValueError("Missing local model " + name)
        client.post(
            "/api/chat",
            json={
                "model": name,
                "messages": [{"role": "user", "content": "你好"}],
                "stream": False,
                "think": False,
                "options": {"num_predict": 8},
            },
        ).raise_for_status()
        (folder / "model-version.json").write_text(json.dumps(model))
    return {"PILOT_MODEL_NAME": name, "PILOT_OLLAMA_BASE_URL": url}


def prepare_capture(folder, model):
    """Keep previous traces separate when the evaluation inputs change."""
    import hashlib

    from aislepilot.evaluation import capture

    source = Path(capture.__file__).parents[1]
    digest = hashlib.sha256(
        b"".join(p.read_bytes() for p in sorted(source.rglob("*.py")))
    ).hexdigest()
    commit = sp.check_output(
        ["git", "-C", ROOT / "AislePilot", "rev-parse", "HEAD"], text=True
    ).strip()
    for path in folder.rglob("run.json"):
        meta = json.loads(path.read_text())
        if (meta["code"], meta["model"], meta["commit"]) != (digest, model, commit):
            archived = folder.with_name(folder.name + "-" + uuid4().hex[:12])
            folder.rename(archived)
            print("Archived", archived, flush=True)
            break


def planning(folder, env):
    from aislepilot.evaluation.tasks import tasks

    ids = [
        "constraint-08",
        "detail-08",
        "empty-08",
        "switch-08",
        "clarify-11",
        "search-11",
    ]
    assert set(ids) <= {t["id"] for t in tasks() if t["split"] == "holdout"}
    report = {}
    for planner in ("single", "rules", "beam"):
        dest = folder / "planning" / planner
        prepare_capture(dest, env["PILOT_MODEL_NAME"])
        sp.run(
            [sys.executable, "-m", "aislepilot.evaluation.runner", dest, "--ids", *ids],
            env={**os.environ, **env, "PILOT_PLANNER": planner},
            check=True,
        )
        summary = json.loads((dest / "summary.json").read_text())
        assert summary["completed"] == len(ids)
        report[planner] = {
            "tasks": summary["tasks"]["all"],
            "checks": summary["checks"],
            "total": summary["total"],
        }
    (folder / "planning.json").write_text(json.dumps(report, indent=2))
    dest = folder / "planning/single"
    limit = (
        max(0, 8 - len((dest / "judge.jsonl").read_text().splitlines()))
        if (dest / "judge.jsonl").exists()
        else 8
    )
    sp.run(
        [
            sys.executable,
            "-m",
            "aislepilot.evaluation.judge",
            dest,
            "--limit",
            str(limit),
        ],
        env={**os.environ, **env},
        check=True,
    )


def live(folder, stage):
    browser = stage == "browser"
    rank, pilot, edge, web = ports(4)
    endpoint = lambda p: f"http://127.0.0.1:{p}"
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        env = dict(
            ollama(stack, folder),
            PILOT_RANK_BASE_URL=endpoint(rank),
            RANK_ENGINE="indexed",
            RANK_INDEX_PATH=str(BASE),
            RANK_FEEDBACK_DB=tmp + "/rank.db",
            PILOT_DATABASE_PATH=tmp + "/pilot.db",
            RANK_EVENT_ORIGIN="synthetic",
        )
        if browser:
            key, service = uuid4().hex, uuid4().hex
            env.update(
                RANK_POSTGRES_DSN=stack.enter_context(database()),
                RANK_GATEWAY_SECRET=key,
                RANK_PILOT_SECRET=service,
                PILOT_GATEWAY_SECRET=key,
                PILOT_SERVICE_SECRET=service,
                GATEWAY_RANK_URL=endpoint(rank),
                GATEWAY_PILOT_URL=endpoint(pilot),
                GATEWAY_RANK_SECRET=key,
                GATEWAY_ADDR=f"127.0.0.1:{edge}",
            )
            from aislerank.data.shared import connect, migrate

            engine = connect(env["RANK_POSTGRES_DSN"])
            migrate(engine)
            engine.dispose()
        wait(
            launch(stack, folder / "live-rank.log", command("aislerank", rank), **env),
            rank,
        )
        if browser:
            wait(
                launch(
                    stack,
                    folder / "live-pilot.log",
                    command("aislepilot", pilot),
                    **env,
                ),
                pilot,
            )
            launch_gateway(folder, stack, env, edge)
            wait(
                launch(
                    stack,
                    folder / "vite.log",
                    [
                        "node",
                        "node_modules/vite/bin/vite.js",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        str(web),
                        "--strictPort",
                    ],
                    cwd=ROOT / "frontend",
                    GATEWAY_PROXY_TARGET=endpoint(edge),
                ),
                web,
            )
            sp.run(
                ["npx", "playwright", "test", "services-live.spec.ts", "--workers=1"],
                cwd="frontend",
                check=True,
                env=dict(
                    os.environ,
                    PLAYWRIGHT_BASE_URL=endpoint(web),
                    AISLE_LIVE_SERVICES="1",
                    AISLE_LIVE_PILOT="1",
                ),
            )
        elif stage == "planning":
            planning(folder, env)
        elif stage == "budget":
            from aislepilot.evaluation.tasks import tasks

            ids = [t["id"] for t in tasks() if t["group"] == "money"]
            dest = folder / "budget"
            prepare_capture(dest, env["PILOT_MODEL_NAME"])
            sp.run(
                [
                    sys.executable,
                    "-m",
                    "aislepilot.evaluation.runner",
                    dest,
                    "--ids",
                    *ids,
                ],
                env={**os.environ, **env},
                check=True,
            )
        else:
            for suite, mode, opts in [
                ("holdout", "runner", ["--split", "holdout"]),
                ("blind", "runner", ["--split", "blind"]),
                ("phase3", "phase3", ["--mode", "live", "--sample"]),
                ("dev", "runner", ["--split", "dev"]),
            ]:
                prepare_capture(folder / suite, env["PILOT_MODEL_NAME"])
                sp.run(
                    [
                        sys.executable,
                        "-m",
                        "aislepilot.evaluation." + mode,
                        folder / suite,
                        *opts,
                    ],
                    env={**os.environ, **env},
                    check=True,
                )

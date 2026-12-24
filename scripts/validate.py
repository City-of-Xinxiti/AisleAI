"""Run isolated validation stages from the repository root and resume matching runs."""

import argparse
import hashlib
import json
import os
import subprocess as sp
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/processed/validation"
TOOLS = ROOT / ".tools/validation"
STAGES = (
    "checks",
    "postgres",
    "catalog",
    "commerce",
    "visual",
    "search",
    "recommend",
    "models",
    "pilot",
    "stream",
    "load",
    "soak",
    "browser",
    "qwen",
    "planning",
    "budget",
    "dense",
    "segments",
)


def call(*cmd, cwd=ROOT, **env):
    print(">", *cmd, flush=True)
    sp.run(cmd, cwd=cwd, env={**os.environ, **env}, check=True)


def execute(stage):
    py = sys.executable
    if not __debug__:
        raise RuntimeError("Enable Python assertions to run validation")
    if stage == "checks":
        call(py, "scripts/check-service-contracts.py")
        call(py, "scripts/pin_images.py")
        call(
            py,
            "-m",
            "ruff",
            "check",
            "AisleRank/src",
            "AislePilot/src",
            "scripts/validation",
            "scripts/validate.py",
            "scripts/test_validation.py",
        )
        call(
            py,
            "-m",
            "coverage",
            "run",
            "--source=AisleRank/src,AislePilot/src",
            "-m",
            "pytest",
            "-q",
            "-rs",
            "AisleRank/tests",
            "AislePilot/tests",
            "scripts/test_validation.py",
        )
        call(py, "-m", "coverage", "report", "--fail-under=44", "--show-missing")
        for name in ["regression", "fixture-search"]:
            call(py, "scripts/" + name + ".py")
        for command in [
            ("go", "vet", "./..."),
            ("go", "test", "-race", "-count=1", "./..."),
            (
                "go",
                "build",
                "-buildvcs=false",
                "-trimpath",
                "-o",
                OUT / "gateway",
                "./cmd/gateway",
            ),
        ]:
            call(*command, cwd=ROOT / "gateway")
        call("npm", "run", "lint", "--", "--deny-warnings", cwd=ROOT / "frontend")
        call("npm", "run", "build", cwd=ROOT / "frontend")
        call("npm", "run", "test:e2e", "--", "--workers=2", cwd=ROOT / "frontend")
        call("bash", "deploy/frontend/test-deploy.sh")
        compose = next(
            (ROOT / ".tools/docker-compose").glob("*/bin/docker-compose"),
            "docker-compose",
        )
        call(
            compose,
            "-f",
            "compose.yaml",
            "-f",
            "compose.platform.yaml",
            "config",
            "--quiet",
            RANK_DB_PASSWORD="test",
            AISLE_GATEWAY_SECRET="g" * 32,
            AISLE_PILOT_SECRET="p" * 32,
        )
    elif stage == "catalog":
        call(
            py,
            "scripts/catalog-audit.py",
            "--probe",
            "20",
            "--output",
            OUT / "catalog.json",
        )
        from collections import Counter

        from aislepilot.evaluation import visual_index
        from aislepilot.evaluation.capture import load

        annotations = load(Path(visual_index.__file__).with_name("visual_labels.jsonl"))
        print(
            "visual labels", Counter((r["category"], r["split"]) for r in annotations)
        )
        counts = [
            r["counts"] for r in json.loads((OUT / "catalog.json").read_text()).values()
        ]
        print("quality", sum(map(Counter, counts), Counter()))
    elif stage in ("stream", "postgres"):
        from validation import platform_checks

        getattr(platform_checks, stage)(OUT)
    elif stage in ("load", "soak", "qwen", "browser", "planning", "budget"):
        from validation import services

        if stage in ("load", "soak"):
            services.load(OUT, sustained=stage == "soak")
        else:
            services.live(OUT, stage)
    elif stage in ("recommend", "segments"):
        from validation.recommend import run

        run(OUT, dense=stage == "segments")
    elif stage == "visual":
        from validation.visual import run

        run(OUT)
    elif stage == "commerce":
        from validation.commerce import run

        run(OUT)
    elif stage == "search":
        from validation.search import run

        run(OUT)
    elif stage == "models":
        for model in ["attribute_graph", "stage5", "joint"]:
            call(py, "-m", "aislerank.evaluation." + model, "--folder", OUT / "models")
        from collections import Counter

        import numpy as np
        from aislerank.config import Settings
        from aislerank.evaluation import drills
        from aislerank.services.releases import assignments, publish, rollback

        drills.OUT = OUT
        events = drills.replay(np.random.default_rng(42))
        cfg = Settings(
            experiments=[
                {
                    "id": "s",
                    "layer": "search",
                    "variants": {"base": 95, "candidate": 5},
                },
                {
                    "id": "r",
                    "layer": "recommendation",
                    "variants": {"itemcf": 50, "hybrid": 50},
                },
            ]
        )
        groups = Counter()
        for i in range(10000):
            labels = assignments(str(i), cfg.experiments, 1)
            assert labels == assignments(str(i), cfg.experiments, 2)
            groups.update([labels["s"], labels["r"]])
        with TemporaryDirectory() as tmp:
            for name in ["sage", "pin"]:
                assert publish(
                    Path(tmp), name, OUT / f"models/{name}.json", "sample", True, 1, 1
                )
            assert rollback(Path(tmp))["release"] == "sage"
        (OUT / "drills.json").write_text(
            json.dumps(
                {"events": events, "groups": groups, "rollback": "sage"}, indent=2
            )
        )
    elif stage == "pilot":
        from validation.services import prepare_capture

        for folder in ("fixture", "fixture-ci"):
            prepare_capture(OUT / folder, "fixture-v1")
        call(py, "-m", "aislepilot.evaluation.runner", OUT / "safety", "--safety")
        call(py, "-m", "aislepilot.evaluation.phase3", OUT / "probes")
        call(py, "scripts/pilot-replay.py", OUT / "fixture")
        call(py, "scripts/pilot-replay.py", OUT / "fixture-ci", "--ci")
    elif stage == "dense":
        from validation.search import dense_sync, run, vector_recall

        dense_sync(OUT)
        vector_recall(OUT)
        run(OUT, dense=True)


def environment():
    paths = [str(TOOLS / "deps"), str(ROOT / "scripts"), os.getenv("PYTHONPATH", "")]
    env = dict(
        os.environ,
        PYTHONPATH=os.pathsep.join(p for p in paths if p),
        COVERAGE_FILE=str(OUT / ".coverage"),
        RANK_FEEDBACK_DB=str(OUT / "feedback.db"),
    )
    if sys.platform == "darwin":
        env.setdefault("PLAYWRIGHT_CHANNEL", "chrome")
        omp = next(
            (ROOT / ".venv").glob("lib/python*/site-packages/sklearn/.dylibs"), None
        )
        if omp:
            env.setdefault("DYLD_FALLBACK_LIBRARY_PATH", str(omp))
    return env


def save(path, data):
    tmp = path.with_suffix(f".{uuid4().hex}.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    tmp.replace(path)


def main():
    os.chdir(ROOT)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", nargs="+", choices=STAGES)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--step", choices=STAGES, help=argparse.SUPPRESS)
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True, parents=True)
    if args.step:
        execute(args.step)
        return
    versions = {
        r: sp.check_output(["git", "-C", r, "rev-parse", "HEAD"], text=True).strip()
        for r in [".", "AisleRank", "AislePilot"]
    }
    code = hashlib.sha256()
    code.update(json.dumps(versions).encode())
    for r in versions:
        code.update(sp.check_output(["git", "-C", r, "diff", "HEAD"]))
    for p in [Path(__file__), *sorted((ROOT / "scripts/validation").glob("*.py"))]:
        code.update(p.read_bytes())
    extra = [
        ROOT / "data/processed/stage5/full.db",
        *sorted((ROOT / "data/raw/amazon_reviews_2023").glob("*/*.jsonl")),
        *sorted((ROOT / "data/processed/search_sample").glob("meta_*.jsonl")),
        *sorted((ROOT / "data/processed/stage6/matching").rglob("manifest.json")),
        *sorted((TOOLS / "encoders").glob("*/version.json")),
        *sorted((TOOLS / "encoders").glob("*/onnx/model_quantized.onnx")),
        *sorted((TOOLS / "encoders").glob("*/tokenizer.json")),
    ]
    for p in extra:
        if p.exists():
            code.update(
                str(
                    (p.relative_to(ROOT), p.stat().st_size, p.stat().st_mtime_ns)
                ).encode()
            )
    code.update(os.getenv("VALIDATION_MODEL", "qwen3:0.6b").encode())
    stamp = code.hexdigest()
    selected = args.only or STAGES
    failed = []
    for name in selected:
        path = OUT / f"status-{name}.json"
        old = json.loads(path.read_text()) if path.exists() else {}
        if args.resume and old.get("state") == "passed" and old.get("stamp") == stamp:
            print(name, "cached")
            continue
        log = OUT / f"run-{name}.log"
        data = {
            "stage": name,
            "state": "running",
            "versions": versions,
            "stamp": stamp,
            "started": time.time(),
            "log": log.name,
        }
        save(path, data)
        print(name, flush=True)
        with log.open("w") as out:
            result = sp.run(
                [sys.executable, __file__, "--step", name],
                check=False,
                stdout=out,
                stderr=sp.STDOUT,
                env=environment(),
            )
        data.update(
            state="failed" if result.returncode else "passed",
            elapsed=round(time.time() - data["started"], 2),
        )
        save(path, data)
        print(name, data["state"], data["elapsed"], flush=True)
        if result.returncode:
            failed.append(name)
    save(
        OUT / "summary.json",
        {
            p.stem[7:]: json.loads(p.read_text())
            for p in sorted(OUT.glob("status-*.json"))
        },
    )
    if failed:
        raise SystemExit("Failed stages: " + ", ".join(failed))


if __name__ == "__main__":
    main()

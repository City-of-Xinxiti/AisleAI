"""Checks for validation inputs, cache behavior and evaluation metrics."""

import json
import sys
from types import SimpleNamespace

import pytest
import validate
from validation.recommend import evaluate, summarize
from validation.search import probes


def test_probe_languages_and_groups():
    rows = probes()
    assert len(set(rows)) == len(rows) == 120
    assert sum(q.isascii() for q in rows) == 60


def test_metrics_use_top_ten_and_top_hundred():
    rows = list(range(102))

    def words(item):
        return {item}

    assert evaluate(rows, 0, words) == [True, True, 1, 1]
    assert evaluate(rows, 10, words) == [False, True, 0, 1]
    assert evaluate(rows, 100, words) == [False, False, 0, 1]
    summary = summarize({"new": [evaluate(rows, k, words) for k in [0, 10]]})
    assert summary["new"] == {
        "users": 2,
        "hit10": 0.5,
        "recall100": 1,
        "ndcg10": 0.5,
        "diversity": 1,
    }


def test_resume_retries_failed_stages_and_invalidates_model(tmp_path, monkeypatch):
    monkeypatch.setattr(validate, "OUT", tmp_path)
    monkeypatch.setattr(
        sys, "argv", ["validate", "--only", "checks", "pilot", "--resume"]
    )
    monkeypatch.setenv("VALIDATION_MODEL", "original")
    calls = []

    def run(cmd, **kwargs):
        calls.append(cmd[-1])
        return SimpleNamespace(returncode=int(len(calls) == 1))

    monkeypatch.setattr(
        validate.sp, "check_output", lambda *a, **kw: "a" if kw.get("text") else b""
    )
    monkeypatch.setattr(validate.sp, "run", run)
    with pytest.raises(SystemExit, match="checks"):
        validate.main()
    status = json.loads((tmp_path / "summary.json").read_text())
    assert status["checks"]["state"] == "failed"
    assert status["pilot"]["state"] == "passed"
    validate.main()
    assert calls == ["checks", "pilot", "checks"]
    monkeypatch.setenv("VALIDATION_MODEL", "updated")
    validate.main()
    assert calls[-2:] == ["checks", "pilot"]

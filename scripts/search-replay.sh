#!/bin/sh
set -eu
python scripts/build-search-sample.py
export RANK_CATALOG_PATHS="$(python -c 'import json,glob;print(json.dumps(sorted(glob.glob("data/processed/search_sample/meta_*.jsonl"))))')"
export RANK_FEEDBACK_DB=data/processed/trial.sqlite
if [ "$#" = 0 ]; then set -- 麦克风 咖啡机 吉他 香水 "guitar strings" "coffee filter"; fi
python -m aislerank.evaluation.funnel --output data/processed/baseline "$@"
RANK_GRAPH_ENABLED=true RANK_CANDIDATE_POLICY=rules python -m aislerank.evaluation.funnel --output data/processed/graph "$@"

"""Exercise installed development libraries without application code or raw data."""

import importlib.metadata
import json
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sklearn.feature_extraction.text import TfidfVectorizer


def main() -> None:
    frame = pd.DataFrame({"title": ["beauty brush", "guitar strings", "kitchen appliance"]})
    vectors = TfidfVectorizer().fit_transform(frame["title"])
    assert vectors.shape[0] == 3
    assert np.isfinite(vectors.data).all()
    with tempfile.TemporaryDirectory() as temporary:
        path = Path(temporary) / "environment-check.parquet"
        pq.write_table(pa.Table.from_pandas(frame), path)
        assert pq.read_table(path).to_pandas().equals(frame)

    app = FastAPI()

    @app.get("/environment-check")
    def check() -> dict[str, str]:
        return {"status": "ok"}

    with TestClient(app) as client:
        response = client.get("/environment-check")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}

    packages = ["fastapi", "uvicorn", "httpx", "pydantic", "numpy", "pandas", "pyarrow", "scikit-learn", "pytest", "ruff"]
    print(json.dumps({"checks": "imports, TF-IDF, Parquet roundtrip, in-memory HTTP",
                      "packages": {name: importlib.metadata.version(name) for name in packages}}, indent=2))


if __name__ == "__main__":
    main()

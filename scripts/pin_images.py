"""Refresh the multi-platform Docker Official Image references."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from urllib.request import Request, urlopen

FILES = [
    Path(d) / "Dockerfile" for d in ("gateway", "frontend", "AisleRank", "AislePilot")
]
IMAGE = re.compile(
    r"^FROM (?!scratch\b)([\w.-]+:[\w.-]+)(?:@sha256:[a-f0-9]{64})?(?= |$)",
    re.MULTILINE,
)


def resolve(image):
    repo, tag = image.split(":")
    with urlopen(
        f"https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/{repo}:pull",
        timeout=20,
    ) as res:
        token = json.load(res)["token"]
    req = Request(
        f"https://registry-1.docker.io/v2/library/{repo}/manifests/{tag}",
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json",
        },
    )
    with urlopen(req, timeout=20) as res:
        raw = res.read()
        digest = "sha256:" + hashlib.sha256(raw).hexdigest()
        platforms = {
            m["platform"]["architecture"]
            for m in json.loads(raw)["manifests"]
            if m.get("platform", {}).get("os") == "linux"
        }
        if (
            res.headers["Docker-Content-Digest"] != digest
            or not {"amd64", "arm64"} <= platforms
        ):
            raise ValueError(image)
        return digest


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--update", action="store_true")
    args = p.parse_args()
    refs = {}
    for path in FILES:
        for line in path.read_text().splitlines():
            if not line.startswith("FROM ") or line.split()[1] == "scratch":
                continue
            m = IMAGE.match(line)
            if not m or (not args.update and "@sha256:" not in m[0]):
                raise ValueError(f"{path} {line}")
            tag = m[1]
            if tag not in refs:
                refs[tag] = resolve(tag) if args.update else m[0].split("@")[1]
            if not args.update and not m[0].endswith(refs[tag]):
                raise ValueError(tag)
    if args.update:
        for path in FILES:
            path.write_text(
                IMAGE.sub(lambda m: f"FROM {m[1]}@{refs[m[1]]}", path.read_text())
            )
    print(refs)


if __name__ == "__main__":
    main()

#!/bin/sh
# Apply one verified set of immutable service images to a Compose project.
set -eu
manifest=${1:?manifest}
project=${2:?compose project}
for key in AISLE_GATEWAY_IMAGE AISLE_RANK_IMAGE AISLE_PILOT_IMAGE; do
  image=$(awk -F= -v key="$key" '$1==key {print $2}' "$manifest")
  printf '%s\n' "$image" | grep -Eq '^[A-Za-z0-9./:_-]+@sha256:[a-f0-9]{64}$'
  [ "$(printf '%s\n' "$image" | wc -l)" -eq 1 ]
  export "$key=$image"
done
compose_release() {
  docker compose -p "$project" -f compose.yaml -f compose.platform.yaml "$@"
}
compose_release config --quiet
compose_release pull rank pilot gateway
compose_release up -d --no-build --wait
curl -fsS http://127.0.0.1:8090/readyz

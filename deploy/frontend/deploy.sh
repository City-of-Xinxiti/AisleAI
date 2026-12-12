#!/usr/bin/env bash
set -euo pipefail

# Explicit release files must win over any login-shell environment variables.
unset FRONTEND_IMAGE FRONTEND_PORT

# Usage: bash deploy.sh staging|production deploy|rollback [image@sha256:...] [state-dir]
target=${1:?Environment is required}
operation=${2:?Operation is required}
image=${3:-}
case "$target" in
  staging) port=8081 ;;
  production) port=8080 ;;
  *) echo 'Environment must be staging or production' >&2; exit 2 ;;
esac
case "$operation" in deploy|rollback) ;; *) echo 'Invalid operation' >&2; exit 2 ;; esac
if [[ "$operation" == deploy && ! "$image" =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]]; then
  echo 'Deploy requires a GHCR image pinned by sha256 digest' >&2
  exit 2
fi

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
state_dir=${4:-/opt/aisleai/$target}
mkdir -p -- "$state_dir"
cd -- "$state_dir"
# The lock also protects manual server-side deployments from overlapping CI jobs.
exec 9>deploy.lock
flock -n 9 || { echo 'A deployment is already running' >&2; exit 1; }

candidate_env=$(mktemp ./candidate-env.XXXXXX)
candidate_compose=$(mktemp ./candidate-compose.XXXXXX)
trap 'rm -f -- "$candidate_env" "$candidate_compose"' EXIT

if [[ "$operation" == rollback ]]; then
  test -f previous.env && test -f previous.compose.yaml || {
    echo 'No previous successful deployment to roll back to' >&2; exit 1;
  }
  cp previous.env "$candidate_env"
  cp previous.compose.yaml "$candidate_compose"
else
  printf 'FRONTEND_IMAGE=%s\nFRONTEND_PORT=%s\n' "$image" "$port" > "$candidate_env"
  cp "$script_dir/compose.yaml" "$candidate_compose"
fi

compose() {
  local env_file=$1 compose_file=$2
  shift 2
  docker compose --project-name "aisleai-$target" --env-file "$env_file" --file "$compose_file" "$@"
}

# Pull and validate before touching the running application.
compose "$candidate_env" "$candidate_compose" config --quiet
compose "$candidate_env" "$candidate_compose" pull
if ! compose "$candidate_env" "$candidate_compose" up -d --wait --wait-timeout 60; then
  echo 'Candidate failed health checks; restoring the active deployment' >&2
  compose "$candidate_env" "$candidate_compose" logs --tail 100 >&2 || true
  if [[ -f active.env && -f active.compose.yaml ]]; then
    if ! compose active.env active.compose.yaml up -d --wait --wait-timeout 60; then
      echo 'RESTORE FAILED: manual intervention required' >&2
    fi
  else
    compose "$candidate_env" "$candidate_compose" down || true
  fi
  printf '%s FAILED %s\n' "$(date -u +%FT%TZ)" "$operation" >> history.log
  exit 1
fi

if [[ -f active.env && -f active.compose.yaml ]]; then
  cp active.env previous.env
  cp active.compose.yaml previous.compose.yaml
fi
cp "$candidate_env" active.env
cp "$candidate_compose" active.compose.yaml
deployed_image=$(sed -n 's/^FRONTEND_IMAGE=//p' active.env)
printf '%s SUCCESS %s %s\n' "$(date -u +%FT%TZ)" "$operation" "$deployed_image" | tee -a history.log

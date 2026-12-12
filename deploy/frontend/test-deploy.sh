#!/usr/bin/env bash
set -euo pipefail

# Exercises deployment state transitions without a Docker daemon or server.
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
test_dir=$(mktemp -d -t aisleai-deploy-test.XXXXXX)
cleanup() {
  case "$test_dir" in */aisleai-deploy-test.*) rm -rf -- "$test_dir" ;; esac
}
trap cleanup EXIT
mkdir "$test_dir/bin"
export PATH="$test_dir/bin:$PATH"
export DOCKER_TEST_LOG="$test_dir/docker.log"

cat > "$test_dir/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$DOCKER_TEST_LOG"
env_file=''
while (($#)); do
  if [[ "$1" == --env-file ]]; then env_file=$2; shift; fi
  if [[ "$1" == pull && "${FAIL_PULL:-0}" == 1 ]]; then exit 1; fi
  if [[ "$1" == up && -n "${FAIL_IMAGE:-}" ]] && grep -Fq "$FAIL_IMAGE" "$env_file"; then exit 1; fi
  shift
done
MOCK
chmod +x "$test_dir/bin/docker"
# Git Bash on Windows has no flock; Linux CI exercises the real lock below.
if ! command -v flock >/dev/null; then
  printf '#!/usr/bin/env bash\nexit 0\n' > "$test_dir/bin/flock"
  chmod +x "$test_dir/bin/flock"
  echo 'flock unavailable; lock exclusion check skipped'
else
  mkdir "$test_dir/locked"
  (
    flock -x 8
    if bash "$script_dir/deploy.sh" staging rollback '' "$test_dir/locked"; then exit 1; fi
  ) 8>"$test_dir/locked/deploy.lock"
fi

image_a="ghcr.io/test/aisleai/frontend@sha256:$(printf 'a%.0s' {1..64})"
image_b="ghcr.io/test/aisleai/frontend@sha256:$(printf 'b%.0s' {1..64})"
state="$test_dir/staging"
run_deploy() { bash "$script_dir/deploy.sh" staging "$1" "${2:-}" "$state"; }

if run_deploy deploy 'ghcr.io/test/aisleai/frontend:latest'; then exit 1; fi
if run_deploy rollback; then exit 1; fi
FRONTEND_IMAGE=unexpected FRONTEND_PORT=9999 run_deploy deploy "$image_a"
grep -Fq "$image_a" "$state/active.env"
grep -q 'FRONTEND_PORT=8081' "$state/active.env"
test ! -e "$state/previous.env"

# A failed pull must leave the running container and recorded release untouched.
before=$(grep -c 'up -d' "$DOCKER_TEST_LOG")
if FAIL_PULL=1 run_deploy deploy "$image_b"; then exit 1; fi
test "$(grep -c 'up -d' "$DOCKER_TEST_LOG")" = "$before"
grep -Fq "$image_a" "$state/active.env"

# An unhealthy candidate must restore the active release and report failure.
if FAIL_IMAGE="$image_b" run_deploy deploy "$image_b"; then exit 1; fi
grep -Fq "$image_a" "$state/active.env"
grep 'up -d' "$DOCKER_TEST_LOG" | tail -1 | grep -q 'active.compose.yaml'

run_deploy deploy "$image_b"
grep -Fq "$image_b" "$state/active.env"
grep -Fq "$image_a" "$state/previous.env"
run_deploy rollback
grep -Fq "$image_a" "$state/active.env"
grep -Fq "$image_b" "$state/previous.env"
cmp "$state/active.compose.yaml" "$script_dir/compose.yaml"

# On a failed first deployment there is no prior release to restore.
if FAIL_IMAGE="$image_b" bash "$script_dir/deploy.sh" production deploy "$image_b" "$test_dir/first-failure"; then exit 1; fi
test ! -e "$test_dir/first-failure/active.env"
grep -q ' down$' "$DOCKER_TEST_LOG"
echo 'Deployment state, failure recovery, and rollback checks passed'

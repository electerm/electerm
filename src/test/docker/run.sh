#!/bin/bash
# Run the e2e or unit-ci suite in the Linux container that mirrors the ubuntu CI
# job, and bring the timings back to the host.
#
#   bash src/test/docker/run.sh unit-ci
#   bash src/test/docker/run.sh 1
#   E2E_WORKERS=4 bash src/test/docker/run.sh 1   # isolated CI workers
#   bash src/test/docker/run.sh 2 --grep bookmark
#   bash src/test/docker/run.sh --build 1        # force an image rebuild
#
# The sshd-dependent e2e specs cannot run on Windows, and some unit-ci specs
# assert POSIX paths and permissions, so this is where the timings that
# src/test/e2e/groups.json is partitioned by come from.
#
# node_modules and the compiled work/app live in the image (both are platform
# specific, so the host's copies are never reused). The test sources, the bin
# scripts and package.json are bind-mounted from the checkout, so editing a spec
# needs no rebuild -- but a change under src/client does, because work/app is
# compiled from the image's copy.
#
# Output on the host: temp/docker-timings/ and temp/docker-results/<target>/
# (playwright failure diagnostics, one dir per target because playwright empties
# its outputDir when a run starts).
#
# test-groups.js reads test-timings/, so repartition from these measurements with
#   node src/build/bin/test-groups.js --timing=temp/docker-timings/e2e-timing-1.json ...
# or move the host's own artifacts out of test-timings/ first: it keeps the
# slowest measurement per spec, so a Windows run left in there wins over Linux.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
image="${ELECTERM_TEST_IMAGE:-electerm-e2e-test}"

usage () {
  echo "usage: bash src/test/docker/run.sh [--build] <unit-ci|1|2|3|4> [extra args]" >&2
}

build=no
if [ "${1:-}" = '--build' ]; then
  build=yes
  shift
fi
target="${1:-}"
case "$target" in
  unit-ci) script=test-unit-ci ;;
  1|2|3|4) script="test$target" ;;
  *) usage; exit 1 ;;
esac
shift

# Git Bash hands docker a /e/... path it would resolve inside its own VM, and
# rewrites anything that looks like a path; cygpath -m plus MSYS_NO_PATHCONV
# keeps both the host and the container side intact.
host_path () {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -m "$1"
  else
    printf '%s' "$1"
  fi
}

staged_ignore=no
cleanup_ignore () {
  if [ "$staged_ignore" = yes ]; then
    rm -f "$root/.dockerignore"
    staged_ignore=no
  fi
}

if [ "$build" = yes ] || ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "[docker-test] building $image (first build takes a while: npm i + compile)"
  # docker reads an ignore file only from the context root, and the repo keeps
  # none there: stage ours for the build, then take it away again. One already
  # in the checkout belongs to whoever put it there and is left alone.
  if [ ! -e "$root/.dockerignore" ]; then
    cp "$here/dockerignore" "$root/.dockerignore"
    staged_ignore=yes
    trap cleanup_ignore EXIT
  fi
  MSYS_NO_PATHCONV=1 docker build -t "$image" \
    -f "$(host_path "$here/Dockerfile")" "$(host_path "$root")"
  cleanup_ignore
fi

mkdir -p "$root/temp/docker-timings" "$root/temp/docker-results/$target"

echo "[docker-test] $script in $image"
# 0192.sync.spec.js talks to real gist/gitee/custom/cloud endpoints and has no
# skip guard, so it needs the same secrets the CI job passes. -e without a value
# forwards them from the host environment when they are set.
# UNIT_CI_CONCURRENCY=4 matches the ubuntu runner's core count: the container
# otherwise uses every core it can see, and its wall clock is not comparable.
MSYS_NO_PATHCONV=1 docker run --rm --init --shm-size=1g \
  -e GIST_TOKEN -e GIST_ID -e GITEE_TOKEN -e GITEE_ID \
  -e CUSTOM_SYNC_URL -e CUSTOM_SYNC_USER -e CUSTOM_SYNC_SECRET \
  -e CLOUD_TOKEN -e CLOUD_SYNC_PASSWORD \
  -e UNIT_CI_CONCURRENCY -e E2E_WORKERS -e E2E_RESET_DISPOSABLE_SSH_HOME=1 \
  -v "$(host_path "$root/src/test"):/repo/src/test" \
  -v "$(host_path "$root/src/build/bin"):/repo/src/build/bin" \
  -v "$(host_path "$root/package.json"):/repo/package.json" \
  -v "$(host_path "$root/temp/docker-timings"):/repo/test-timings" \
  -v "$(host_path "$root/temp/docker-results/$target"):/repo/test-results" \
  -w /repo "$image" \
  bash -ec '
    if [[ -n ${E2E_WORKERS:-} ]]; then
      bash src/build/bin/local-ssh-test-server.sh --workers "$E2E_WORKERS"
      exec npm run "$@"
    fi
    bash src/build/bin/local-ssh-test-server.sh
    exec xvfb-run -a npm run "$@"
  ' electerm-test "$script" -- "$@"

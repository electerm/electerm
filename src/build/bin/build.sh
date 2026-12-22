#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."

branch=build-only
git fetch origin master
git branch -f "$branch" FETCH_HEAD

# Recreate the remote branch so an unchanged master still triggers CI.
remote_branch=$(git ls-remote --heads origin "refs/heads/$branch")
if [[ -n "$remote_branch" ]]; then
  git push origin --delete "refs/heads/$branch"
fi
git push -u origin "refs/heads/$branch"

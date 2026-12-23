#!/usr/bin/env bash
# One-time bootstrap. Can be read via git show before this file is checked out.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0

fail() { echo "$*" >&2; exit 1; }

main() {
  local sha="${1-}" branch=codex/issue-first-discussions unit=gonglun-auto-update
  local remote previous tracking api_id digest tip files ref tool file image
  [[ "$#" = 1 && "$sha" =~ ^[a-f0-9]{40}$ ]] || fail 'Provide the exact published commit.'
  [ "$EUID" = 0 ] && [ -d /run/systemd/system ] || fail 'Run as root on the production systemd host.'
  [ "$(pwd -P)" = /root/projects/public-opinion ] && [ "$(git rev-parse --show-toplevel)" = "$PWD" ] ||
    fail 'Run in /root/projects/public-opinion on the production host.'
  for tool in systemctl flock docker curl sha256sum git; do command -v "$tool" >/dev/null || fail "Missing $tool."; done
  exec 9< deploy
  flock -n 9 || fail 'Another update is running.'
  remote="$(git remote get-url origin)"
  [[ "$remote" =~ ^(https://github\.com/|git@github\.com:)TheMaJunjian/public-opinion(\.git)?$ ]] ||
    fail 'Unexpected GitHub origin.'
  previous="$(git symbolic-ref --short HEAD)"
  tracking="$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}')"
  [ "$tracking" = "origin/$previous" ] || fail 'Unexpected upstream.'
  files="$(git status --porcelain --untracked-files=no)"
  [ -z "$files" ] || fail 'Tracked files have local changes.'
  if [ "$previous" != "$branch" ]; then
    # Only transition the known old deployment. Never reset or delete its branch.
    [ "$previous" = codex/frontend-implementation-rewrite ] &&
      [ "$(git rev-parse HEAD)" = a3c78f4d91442d038ecd425d62619017dfbea7fd ] ||
      fail 'Unexpected checkout. Switch to the production branch manually.'
  fi
  ref="refs/heads/$branch"
  tip="$(git ls-remote --exit-code --refs origin "$ref")"
  [ "$tip" = "$sha"$'\t'"$ref" ] || fail 'The requested revision is no longer the branch tip.'
  [ "$(git ls-remote --exit-code --refs origin "refs/tags/server-$sha")" = "$sha"$'\t'"refs/tags/server-$sha" ] ||
    fail 'The server release tag is missing or points elsewhere.'
  api_id="$(docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod ps -q api)"
  [ -n "$api_id" ] || fail 'Expected an existing production API.'
  image="$(docker inspect --format '{{.Config.Image}}' "$api_id")"
  [[ "$image" =~ ^gonglun:sha-[0-9a-f]{40}$ ]] &&
    [ "$(cat deploy/.env.image)" = "$(printf 'GONGLUN_IMAGE=%s\nGONGLUN_DEPLOY_MODE=production' "$image")" ] ||
    fail 'Production record and running API do not match.'
  digest="$(git show "$sha:deploy/verify-release.mjs" | docker exec -i "$api_id" node --input-type=module - "$sha")"
  [[ "$digest" =~ ^[0-9a-f]{64}$ ]] || fail 'No successful release for this push.'
  printf 'Verified %s. Previous checkout: %s. Current API: %s\n' "$sha" "$previous" "$image"

  if [ "$previous" != "$branch" ]; then
    if ! git config --get-all remote.origin.fetch | grep -Fxq -e '+refs/heads/*:refs/remotes/origin/*' -e "+$ref:refs/remotes/origin/$branch"; then
      git remote set-branches --add origin "$branch"
    fi
  fi
  git fetch --no-tags origin "$ref:refs/remotes/origin/$branch"
  [ "$(git rev-parse "origin/$branch")" = "$sha" ] || fail 'Production branch advanced during setup.'
  if git show-ref --verify --quiet "$ref"; then
    git merge-base --is-ancestor "$ref" "$sha" || fail 'Cannot fast-forward the production branch.'
    [ "$(git rev-parse --abbrev-ref --symbolic-full-name "$branch@{upstream}")" = "origin/$branch" ] ||
      fail 'Unexpected production branch upstream.'
    if [ "$previous" != "$branch" ]; then git switch "$branch"; fi
    git merge --ff-only "$sha"
  else
    git switch --track "origin/$branch"
  fi
  [ "$(git rev-parse HEAD)" = "$sha" ] || fail 'Unexpected checkout after fast-forward.'
  for file in "$unit.service" "$unit.timer"; do
    if [ -e "/etc/systemd/system/$file" ] && ! cmp -s "deploy/$file" "/etc/systemd/system/$file"; then
      fail "Existing $file differs. Review it before reinstalling."
    fi
  done
  install -m 0644 "deploy/$unit.service" "deploy/$unit.timer" /etc/systemd/system/
  systemctl daemon-reload
  flock -u 9
  # Run the first update independently of the SSH connection. Enable future ones
  # only after the requested image is actually running and healthy.
  if ! systemctl start "$unit.service"; then
    fail "First update failed. Inspect journalctl -u $unit.service on the server."
  fi
  api_id="$(docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod ps -q api)"
  [ "$(docker inspect --format '{{.Config.Image}} {{.State.Health.Status}}' "$api_id")" = "gonglun:sha-$sha healthy" ] &&
    grep -Fxq "GONGLUN_IMAGE=gonglun:sha-$sha" deploy/.env.image || fail 'The requested release is not healthy.'
  docker exec "$api_id" node -e 'const r=await fetch("http://127.0.0.1:3000/api/health",{signal:AbortSignal.timeout(10000)});if(!r.ok||!(await r.json()).ok)process.exit(1)' --input-type=module
  systemctl enable --now "$unit.timer"
  systemctl is-enabled --quiet "$unit.timer"
  systemctl is-active --quiet "$unit.timer"
  echo "Gonglun automatic updates enabled. Healthy production revision: $sha"
}

main "$@"; exit

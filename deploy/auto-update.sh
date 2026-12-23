#!/usr/bin/env bash
# Sourced by update.sh under its exclusive lock. All checks run before advancing HEAD.
select_verified_release() {
  local ref="refs/heads/codex/issue-first-discussions" remote entry current api_id tag
  local -a record
  [ "refs/heads/$branch" = "$ref" ] && [ "$upstream" = "origin/$branch" ] || {
    echo 'Automatic deployment requires codex/issue-first-discussions tracking the same branch on origin.' >&2
    return 1
  }
  remote="$(git remote get-url origin)"
  [[ "$remote" =~ ^(https://github\.com/|git@github\.com:)TheMaJunjian/public-opinion(\.git)?$ ]] || {
    echo 'Automatic deployment requires the official GitHub origin.' >&2
    return 1
  }
  mapfile -t record < "$script_dir/.env.image"
  [ "${#record[@]}" = 2 ] && [ "${record[1]}" = GONGLUN_DEPLOY_MODE=production ] &&
    [[ "${record[0]}" =~ ^GONGLUN_IMAGE=gonglun:sha-([0-9a-f]{40})$ ]] || {
    echo 'Expected an existing production deployment.' >&2
    return 1
  }
  current="${BASH_REMATCH[1]}"
  entry="$(git ls-remote --exit-code --refs origin "$ref")"
  target="${entry%%$'\t'*}"
  [[ "$target" =~ ^[0-9a-f]{40}$ ]] && [ "$entry" = "$target"$'\t'"$ref" ] || {
    echo 'Could not identify the production branch tip.' >&2
    return 1
  }
  if [ "$target" = "$current" ] && [ "$(git rev-parse HEAD)" = "$current" ]; then
    echo "Already deployed: $current"
    exit 0
  fi
  if [ -f "$script_dir/.env.auto-attempt" ] && grep -Fxq "GONGLUN_IMAGE=gonglun:sha-$target" "$script_dir/.env.auto-attempt"; then
    echo "An earlier replacement of $target did not finish. Inspect the service before retrying manually." >&2
    return 1
  fi
  tag="refs/tags/server-$target"
  entry="$(git ls-remote --refs origin "$tag")"
  if [ -z "$entry" ]; then
    echo "No published tag yet for $target. Keeping $current."
    exit 0
  fi
  [ "$entry" = "$target"$'\t'"$tag" ] || { echo 'Release tag does not match the branch tip.' >&2; return 1; }

  # Reuse the running Node runtime. No host npm install, GitHub token or login key.
  api_id="$("${compose[@]}" ps -q api)"
  [ -n "$api_id" ] && [ "$(docker inspect --format '{{.Config.Image}}' "$api_id")" = "gonglun:sha-$current" ] || {
    echo 'Running API differs from the production record. Check it before automatic updates.' >&2
    return 1
  }
  manifest="$(docker exec -i "$api_id" node --input-type=module - "$target" < "$script_dir/verify-release.mjs")"
  if [ "$manifest" = waiting ]; then
    echo "No successful push workflow for $target. Keeping $current."
    exit 0
  fi
  [[ "$manifest" =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid release manifest digest.' >&2; return 1; }
  echo "Verified release: $target"
  if [ "$mode" = --check-auto ]; then exit 0; fi

  stage='fast-forwarding to the verified release'
  git fetch --no-tags origin "$ref:refs/remotes/origin/$branch"
  if [ "$(git rev-parse '@{upstream}')" != "$target" ]; then
    echo 'A newer push arrived during verification. Waiting for its own release.'
    exit 0
  fi
  git merge-base --is-ancestor HEAD "$target" || { echo 'Cannot fast-forward this checkout.' >&2; return 1; }
  git merge --ff-only "$target"
}

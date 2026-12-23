#!/usr/bin/env bash
set -euo pipefail

# Keep the complete workflow in a parsed function: git pull may update this file
# while it is running. The deployment script is opened only after the pull.
main() {
  local mode=manual target='' manifest=''
  case "$#:${1-}" in
    0:) ;;
    1:--auto|1:--check-auto) mode="$1" ;;
    *) echo 'Usage: bash deploy/update.sh [--check-auto|--auto]' >&2; return 2 ;;
  esac

  local script_dir repo_root branch commit previous_commit upstream checkout_status service container state api_id actual_image
  script_dir="$(cd "$(dirname "$0")" && pwd)"
  repo_root="$(cd "$script_dir/.." && pwd)"
  cd "$repo_root"

  stage='checking the checkout'
  trap 'status=$?; if [ "$status" -ne 0 ]; then echo "Production update failed during: $stage (exit $status)." >&2; fi' EXIT
  if command -v flock >/dev/null; then
    exec 9< "$script_dir"
    flock -n 9 || { echo 'Another update is running.' >&2; return 1; }
  elif [ "$mode" != manual ]; then
    echo 'Automatic updates require flock.' >&2
    return 1
  fi
  branch="$(git symbolic-ref --quiet --short HEAD)" || { echo 'Check out the deployment branch first.' >&2; return 1; }
  upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}')"
  checkout_status="$(git status --porcelain --untracked-files=no)"
  [ -z "$checkout_status" ] || { echo 'Tracked files have local changes. Resolve them before updating.' >&2; return 1; }
  local -a compose=(docker compose -f "$script_dir/docker-compose.prod.yml" --env-file "$script_dir/.env.prod")
  local proxy=caddy
  if [ -f "$script_dir/.env.prod.nginx" ]; then
    proxy=nginx
    compose=(docker compose -f "$script_dir/docker-compose.prod.yml" -f "$script_dir/docker-compose.nginx.yml" --env-file "$script_dir/.env.prod.nginx" --env-file "$script_dir/.env.prod")
  fi
  if [ "$mode" = manual ]; then
    previous_commit="$(git rev-parse --short HEAD)"
    printf 'Branch: %s (upstream: %s)\nPrevious checkout: %s\n' "$branch" "$upstream" "$previous_commit"
    echo 'Previous deployment:'
    if [ -f "$script_dir/.env.image" ]; then
      cat "$script_dir/.env.image"
    else
      echo '(no deployment record yet)'
    fi
    stage='pulling code'
    git pull --ff-only
  else
    stage='checking the automatic release'
    export GIT_TERMINAL_PROMPT=0
    source "$script_dir/auto-update.sh"
    select_verified_release
  fi
  commit="$(git rev-parse HEAD)"
  [ "$commit" = "$(git rev-parse '@{upstream}')" ] || { echo 'The checkout differs from its upstream. Resolve local commits before deploying.' >&2; return 1; }
  printf 'Updated checkout: %s\n' "$commit"

  stage='deploying production'
  if [ "$mode" = manual ]; then
    bash "$script_dir/deploy.sh" --production
  else
    [ "$commit" = "$target" ] || { echo 'Checkout changed after verification.' >&2; return 1; }
    bash "$script_dir/deploy.sh" --production --verified "$target" "$manifest"
  fi

  stage='checking the deployment'
  export GONGLUN_IMAGE="gonglun:sha-$commit"
  "${compose[@]}" ps
  for service in postgres api "$proxy"; do
    container="$("${compose[@]}" ps -q "$service")"
    [ -n "$container" ] || { echo "Missing running service: $service" >&2; return 1; }
    state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container")"
    case "$service:$state" in
      postgres:running\ healthy|api:running\ healthy|caddy:running\ healthy|caddy:running\ none|nginx:running\ healthy) ;;
      *) echo "Service check failed: $service ($state)" >&2; return 1 ;;
    esac
    if [ "$service" = api ]; then api_id="$container"; fi
  done
  actual_image="$(docker inspect --format '{{.Config.Image}}' "$api_id")"
  [ "$actual_image" = "$GONGLUN_IMAGE" ] || { echo "The API is running an unexpected image: $actual_image" >&2; return 1; }
  "${compose[@]}" exec -T api node -e 'fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(10000) }).then(async r => { if (!r.ok || (await r.json()).ok !== true) throw new Error("Unhealthy API"); console.log("API health check passed."); }).catch(e => { console.error(e.message); process.exit(1); })'
  if [ "$mode" = --auto ]; then
    [ "$(cat "$script_dir/.env.auto-attempt")" = "$(printf 'GONGLUN_IMAGE=%s\nGONGLUN_DEPLOY_MODE=production' "$GONGLUN_IMAGE")" ] ||
      { echo 'The pending deployment record does not match the running API.' >&2; return 1; }
    mv -f -- "$script_dir/.env.auto-attempt" "$script_dir/.env.image"
  fi
  echo 'Current deployment:'
  cat "$script_dir/.env.image"
  [ "$(cat "$script_dir/.env.image")" = "$(printf 'GONGLUN_IMAGE=%s\nGONGLUN_DEPLOY_MODE=production' "$GONGLUN_IMAGE")" ] || { echo 'The deployment record does not match the requested production revision.' >&2; return 1; }
  printf 'Production update and checks passed: %s (%s)\n' "$branch" "$commit"
}

# Parse the exit with the call so Bash never resumes reading a replaced file.
main "$@"; exit

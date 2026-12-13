#!/usr/bin/env bash
# Switch only the two edge services of an existing, single-domain production site.
# The application image, database and Caddy volumes stay in place.
set -euo pipefail
umask 077

die() { echo "错误：$*" >&2; exit 1; }
usage() { echo '用法：bash deploy/nginx.sh prepare|enable|check|test-renewal|renew|rollback'; }
case "$*" in
  prepare|enable|check|test-renewal|renew|rollback) action="$1" ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

cd "$(dirname "$0")"
here="$(pwd -P)"
state=/etc/gonglun/nginx
units=/etc/systemd/system
unit=gonglun-nginx-renew
marker=.env.prod.nginx
tls="$state/tls"
www="$state/webroot"
# Certbot 5.11.0, official multi-architecture manifest.
certbot_image=certbot/certbot@sha256:4f127fb6dd85678252f90895a50ff724508d0623f159c8c846fb4203a012b430

[[ $EUID = 0 && $here =~ ^/[a-zA-Z0-9_./-]+$ ]] || die '请用 root 在不含空格和特殊字符的部署路径下运行。'
if [[ ! -f .env.prod || ! -f .env.image ]] || ! grep -qx 'GONGLUN_DEPLOY_MODE=production' .env.image; then
  die '仅支持使用默认配置文件并已成功部署的正式站点。'
fi
for cmd in docker curl openssl timeout flock systemctl; do command -v "$cmd" >/dev/null || die "缺少 $cmd"; done
exec 9>"/run/lock/$unit.lock"
flock -n 9 || die '另一项代理切换或续签任务尚未完成。'

# Use the same files for interactive runs and the unattended renewal service.
unset DOMAIN GONGLUN_NGINX_TLS_DIR GONGLUN_NGINX_WEBROOT GONGLUN_IMAGE COMPOSE_PROFILES
export COMPOSE_REMOVE_ORPHANS=false COMPOSE_IGNORE_ORPHANS=true
[[ -z ${COMPOSE_PROJECT_NAME:-} ]] || die '请将 COMPOSE_PROJECT_NAME 固定在 .env.prod 中，并取消 shell 中的同名变量。'
base=(docker compose -f docker-compose.prod.yml --env-file .env.prod --env-file .env.image)
domain="$("${base[@]}" config --environment | sed -n 's/^DOMAIN=//p')"
[[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ && ${#domain} -le 253 ]] ||
  die 'DOMAIN 必须是单个小写公网域名，不含协议、端口或路径。'
live="$state/letsencrypt/live/$domain"
configuration() { printf 'GONGLUN_NGINX_TLS_DIR=%s\nGONGLUN_NGINX_WEBROOT=%s\n' "$tls" "$www"; }
edge() {
  GONGLUN_NGINX_TLS_DIR="$tls" GONGLUN_NGINX_WEBROOT="$www" docker compose \
    -f docker-compose.prod.yml -f docker-compose.nginx.yml --env-file .env.prod --env-file .env.image "$@"
}

# Never take ownership of a hand-maintained installation, or a second project.
managed=false
if [[ -e $marker || -L $marker ]]; then
  if [[ ! -f $marker || -L $marker ]] || ! configuration | cmp -s - "$marker"; then
    die "已有自管的 $marker，请沿用原来的证书与回退流程。"
  fi
  managed=true
fi
if [[ -e $state || -L $state ]]; then
  [[ -d $state && ! -L $state && -f $state/site && $(cat "$state/site") = "$here $domain" ]] ||
    die "$state 已存在且不属于当前站点，未覆盖。"
fi
case "$action" in
  prepare|enable)
    if $managed; then die '已经选择了 Nginx。请运行 check 或 rollback。'; fi
    if grep -Eq '^[[:space:]]*(export[[:space:]]+)?GONGLUN_NGINX_(TLS_DIR|WEBROOT)[[:space:]]*=' .env.prod; then
      die '请先检查 .env.prod 中已有的 Nginx 路径，避免下次部署时覆盖托管设置。'
    fi ;;
  renew|test-renewal)
    $managed || die '未启用托管续签的 Nginx。'
    [[ -f "$state/letsencrypt/renewal/$domain.conf" ]] || die 'Certbot 续签配置丢失，请检查证书目录。' ;;
esac

# Always bound the duration of user-facing probes, even during a failed cutover.
request() { curl -q --noproxy '*' -fsS --connect-timeout 3 --max-time 8 "$@"; }
healthy() {
  local target="${1:-443}" args=()
  if [[ $target != public ]]; then args=(--connect-to "$domain:443:127.0.0.1:$target"); fi
  [[ $(request "${args[@]}" "https://$domain/api/health") = '{"ok":true}' ]] &&
    [[ $(request "${args[@]}" -o /dev/null -w '%{http_code}' "https://$domain/") = 200 ]]
}
retry() {
  for _ in {1..10}; do
    if "$@" 2>/dev/null; then return 0; fi
    sleep 1
  done
  "$@"
}
redirect() {
  [[ $(request --connect-to "$domain:80:127.0.0.1:${1:-80}" -o /dev/null -w '%{http_code} %{redirect_url}' \
    "http://$domain/api/health") = "308 https://$domain/api/health" ]]
}
token=''
challenge() {
  local port="${1:-80}" path="/.well-known/acme-challenge/$token"
  [[ $(request --connect-to "$domain:80:127.0.0.1:$port" "http://$domain$path") = "$token" ]]
}
make_token() {
  token="$(openssl rand -hex 24)"
  printf '%s' "$token" > "$www/.well-known/acme-challenge/$token"
  chmod 644 "$www/.well-known/acme-challenge/$token"
}
original_api=''
original_db=''
backends() {
  local id service
  for service in api postgres; do
    id="$("${base[@]}" ps -q "$service")"
    [[ -n $id && $(docker inspect -f '{{.State.Health.Status}}' "$id") = healthy ]] || die "$service 未就绪。"
    if [[ $service = api ]]; then
      [[ ${original_api:-$id} = "$id" ]] || die 'API 容器在操作期间发生变化。'
      original_api="$id"
    else
      [[ ${original_db:-$id} = "$id" ]] || die '数据库容器在操作期间发生变化。'
      original_db="$id"
    fi
  done
  local limit
  limit="$(docker exec "$original_api" printenv GONGLUN_GIT_STREAM_LIMIT)"
  echo "站点 $domain，API 与 PostgreSQL 健康，GONGLUN_GIT_STREAM_LIMIT=${limit:-未限制}"
}
certbot() {
  docker run --rm -v "$state/letsencrypt:/etc/letsencrypt" -v "$www:/var/www/acme" \
    "$certbot_image" "$@" --non-interactive --cert-name "$domain"
}
verify_pair() {
  local dir="$1"
  openssl x509 -in "$dir/fullchain.pem" -noout -checkend 86400
  openssl verify -purpose sslserver -verify_hostname "$domain" -untrusted "$dir/fullchain.pem" "$dir/fullchain.pem"
  cmp -s <(openssl x509 -in "$dir/fullchain.pem" -pubkey -noout) \
    <(openssl pkey -in "$dir/privkey.pem" -pubout) || die '证书与私钥不匹配。'
}
serving_cert() {
  local fingerprint
  fingerprint="$(timeout 8 openssl s_client -connect 127.0.0.1:443 -servername "$domain" </dev/null 2>/dev/null |
    openssl x509 -noout -sha256 -fingerprint)" || return 1
  [[ -n $fingerprint && $fingerprint = "$(openssl x509 -in "$tls/fullchain.pem" -noout -sha256 -fingerprint)" ]]
}
copy_pair() {
  local from="$1" to="$2" file
  for file in privkey.pem fullchain.pem; do
    install -m 600 "$from/$file" "$to/$file.new"
  done
  for file in privkey.pem fullchain.pem; do
    mv -f "$to/$file.new" "$to/$file"
  done
}

# The throwaway HTTP server publishes no host ports. Caddy continues to serve
# HTTPS and forwards only ACME validation paths while Certbot is issuing.
helper=''
saved_config=''
caddy_id=''
restore_caddy_config() {
  if [[ -n $saved_config ]]; then
    docker exec -i "$caddy_id" caddy reload --config - <<< "$saved_config" || return 1
    saved_config=''
  fi
}
stop_helper() {
  if [[ -n $helper ]]; then
    docker stop -t 2 "$helper" >/dev/null || return 1
    helper=''
  fi
}
issue() {
  local confirmation email name network
  local contact=()
  echo "将为 $domain 向 Let's Encrypt 申请证书，现有 HTTPS 保持运行。"
  echo '请先阅读 https://letsencrypt.org/repository/ 中的订户协议。'
  read -r -p "同意协议并开始签发请输入 $domain，其他输入取消：" confirmation
  [[ $confirmation = "$domain" ]] || die '已取消，未请求证书。'
  read -r -p '证书账户邮箱（可直接回车跳过）：' email
  if [[ -n $email ]]; then contact=(--email "$email"); fi
  docker run --rm "$certbot_image" --version
  network="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "$caddy_id")"
  [[ $network =~ ^[a-zA-Z0-9_.-]+$ ]] || die '需要默认的单一 Compose 网络。'
  name="gonglun-challenge-${token:0:12}"
  helper="$(docker run --rm -d --name "$name" --network "$network" -v "$www:/www:ro" \
    --entrypoint caddy "$(docker inspect -f '{{.Image}}' "$caddy_id")" file-server --root /www --listen :8080)"
  local current
  current="$(docker exec "$caddy_id" wget -qO- http://127.0.0.1:2019/config/)"
  [[ $current = '{'* ]] || die '无法保存 Caddy 当前配置。'
  saved_config="$current"
  {
    cat Caddyfile
    cat <<CADDY

http://$domain {
    handle /.well-known/acme-challenge/* {
        reverse_proxy $name:8080
    }
    handle {
        redir https://$domain{uri} 308
    }
}
CADDY
  } | docker exec -i "$caddy_id" caddy reload --config - --adapter caddyfile
  if ! retry challenge || ! redirect || ! healthy; then die '临时验证路径或原站点检查失败。'; fi
  certbot certonly --webroot --webroot-path /var/www/acme --keep-until-expiring \
    --agree-tos --no-eff-email "${contact[@]}" -d "$domain"
  restore_caddy_config
  stop_helper
  if ! healthy || ! redirect; then die 'Caddy 恢复后站点检查失败。'; fi
  verify_pair "$live"
  copy_pair "$live" "$tls"
}
preview() {
  local http https
  [[ -f "$state/letsencrypt/renewal/$domain.conf" ]] || die '请先执行 prepare。'
  verify_pair "$tls"
  # Compose run leaves the public ports alone. Test the real template, DNS,
  # host name, trusted certificate, API, redirect and challenge response.
  helper="$(edge run --rm -d -T --no-deps -p 127.0.0.1::80 -p 127.0.0.1::443 nginx)"
  http="$(docker port "$helper" 80/tcp)"
  https="$(docker port "$helper" 443/tcp)"
  [[ $http = 127.0.0.1:* && $https = 127.0.0.1:* ]] || die '预检端口不是回环地址。'
  if ! retry healthy "${https##*:}" || ! redirect "${http##*:}" || ! challenge "${http##*:}"; then
    die 'Nginx 预检失败，Caddy 保持运行。'
  fi
  stop_helper
  echo 'Nginx 本机预检通过，域名、证书链、首页、健康接口、跳转和验证文件均正常。'
}

timer_files() {
  local file
  for file in "$units/$unit.service" "$units/$unit.timer"; do
    if [[ -e $file || -L $file ]]; then
      if [[ ! -f $file || -L $file ]] || ! grep -Fxq "# Gonglun $here" "$file"; then
        die "将保留已有的 $file，请检查。"
      fi
    fi
  done
}
install_timer() {
  timer_files
  cat > "$units/$unit.service" <<SERVICE
# Gonglun $here
[Unit]
Description=Renew the Gonglun Nginx certificate
After=docker.service network-online.target
Wants=network-online.target
ConditionPathExists=$here/$marker

[Service]
Type=oneshot
TimeoutStartSec=30min
ExecStart=/bin/bash $here/nginx.sh renew
SERVICE
  cat > "$units/$unit.timer" <<TIMER
# Gonglun $here
[Unit]
Description=Check the Gonglun Nginx certificate twice daily

[Timer]
OnCalendar=*-*-* 03,15:00:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
TIMER
  chmod 644 "$units/$unit.service" "$units/$unit.timer"
  systemctl daemon-reload
}
check_nginx() {
  edge exec -T nginx nginx -t </dev/null
  retry healthy || die '本机 HTTPS 检查失败。'
  serving_cert || die '站点实际返回的证书与 Nginx 证书文件不同。'
  redirect || die 'HTTP 转 HTTPS 检查失败。'
  challenge || die 'HTTP-01 验证路径不可用。'
  healthy public || die '域名访问失败。'
}
rollback() {
  echo '正在切回 Caddy，保留 Nginx 证书、数据库和原 API。'
  edge stop -t 4 nginx || return 1
  # A later checkout can replace the bind-mounted Caddyfile. Refresh the
  # container, retaining its certificate and configuration volumes.
  if ! "${base[@]}" up -d --no-deps --no-build --pull never --force-recreate caddy || ! retry healthy || ! redirect; then
    echo 'Caddy 未就绪，尝试重新启动 Nginx。' >&2
    "${base[@]}" stop caddy && edge up -d --no-deps --no-build --pull never --force-recreate nginx
    return 1
  fi
  if [[ -f $marker ]]; then mv -f "$marker" "$state/last-nginx.env" || return 1; fi
  systemctl disable --now "$unit.timer" || echo '请手动检查续签定时器状态。' >&2
  echo '已恢复 Caddy，HTTPS 和健康接口通过。'
}
switching=false
cleanup() {
  local status=$?
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  if $switching; then
    rollback || echo '自动回退未通过，请检查 docker compose 状态并执行 rollback。' >&2
  fi
  restore_caddy_config || echo '恢复 Caddy 配置失败，请检查其运行状态。' >&2
  stop_helper
  if [[ -n $token ]]; then rm -f -- "$www/.well-known/acme-challenge/$token"; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

case "$action" in
  rollback)
    $managed || die '没有本脚本启用的 Nginx。'
    timer_files
    rollback
    exit ;;
  renew)
    # Retry publication even if the certificate was already renewed on a
    # previous run but the proxy was unavailable then.
    certbot renew --quiet --no-random-sleep-on-renew
    verify_pair "$live"
    if ! cmp -s "$live/fullchain.pem" "$tls/fullchain.pem" || ! cmp -s "$live/privkey.pem" "$tls/privkey.pem"; then
      install -d -m 700 "$state/previous"
      copy_pair "$tls" "$state/previous"
      copy_pair "$live" "$tls"
      if ! edge exec -T nginx nginx -t; then
        copy_pair "$state/previous" "$tls"
        die '新证书验证失败，已还原证书文件。'
      fi
    fi
    # Avoid leaving old workers draining long-lived SSE streams on every
    # timer tick. A failed reload is retried even when the files now match.
    if ! serving_cert; then
      edge exec -T nginx nginx -s reload
      retry serving_cert || die '重载后仍未读到新证书。'
    fi
    exit ;;
  test-renewal)
    certbot renew --dry-run --no-random-sleep-on-renew
    exit ;;
esac

backends
if [[ $action = check ]]; then
  if $managed; then
    [[ -d $www/.well-known/acme-challenge ]] || die '缺少 HTTP-01 验证目录。'
    make_token
    check_nginx
    if ! systemctl is-active --quiet "$unit.timer" || ! systemctl is-enabled --quiet "$unit.timer"; then
      die "请检查 $unit.timer"
    fi
    openssl x509 -in "$tls/fullchain.pem" -noout -enddate
    echo '通过：Nginx、HTTPS、HTTP-01 验证路径与续签定时器正常。'
  else
    if [[ -z $("${base[@]}" ps -q caddy) ]] || ! healthy || ! redirect || ! healthy public; then
      die '请检查原 Caddy 和公网域名。'
    fi
    echo '通过：当前使用 Caddy，HTTPS 与健康接口正常。'
  fi
  exit
fi

systemctl show --property=Version >/dev/null || die '需要使用 systemd 的 Linux 主机。'
timer_files
caddy_id="$("${base[@]}" ps -q caddy)"
[[ -n $caddy_id && $(docker exec "$caddy_id" printenv DOMAIN) = "$domain" ]] ||
  die '需要由同一项目的原 Caddy 提供此域名的 HTTPS。'
if ! healthy || ! redirect || ! healthy public; then die '原站点 HTTPS 或跳转异常，已停止。'; fi
if [[ $action = prepare ]]; then
  install -d -m 700 "$state" "$state/letsencrypt" "$tls"
  printf '%s %s\n' "$here" "$domain" > "$state/site"
  install -d -m 755 "$www" "$www/.well-known" "$www/.well-known/acme-challenge"
  edge run --rm -T --no-deps --entrypoint nginx nginx -v </dev/null
  make_token
  issue
  preview
  echo '准备完成，公网仍使用 Caddy。请在可短暂断开连接的时段执行 bash deploy/nginx.sh enable。'
  exit
fi

[[ -f $state/site ]] || die '请先执行 prepare。'
make_token
preview
install_timer
pending="$(mktemp "$marker.XXXXXX")"
configuration > "$pending"
mv -n "$pending" "$marker"
[[ ! -e $pending ]] || die "出现新的 $marker，已取消切换。"
switching=true
"${base[@]}" stop -t 4 caddy
edge up -d --no-deps --no-build --pull never --force-recreate --wait --wait-timeout 45 nginx
check_nginx
echo '正在向测试 CA 演练续签，不会替换正式证书。'
certbot renew --dry-run --no-random-sleep-on-renew
systemctl enable --now "$unit.timer"
systemctl is-enabled --quiet "$unit.timer"
systemctl is-active --quiet "$unit.timer"
backends
switching=false
echo "切换完成。https://$domain 已由 Nginx 提供服务，自动续签已启用。"

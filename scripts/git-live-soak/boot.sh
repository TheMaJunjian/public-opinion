#!/bin/sh
set -eu
# This container has only loopback. No persistent volume, port mapping or production environment.
export POSTGRES_USER=fixture POSTGRES_DB=fixture POSTGRES_PASSWORD=fixture
export DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:5432/fixture
docker-entrypoint.sh postgres -c listen_addresses=127.0.0.1 "$@" &
postgres=$!
until pg_isready -h 127.0.0.1 -q -U fixture; do kill -0 "$postgres"; sleep 0.2; done
if [ -x /usr/sbin/nginx ]; then
  mkdir -p /etc/nginx/tls
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -subj /CN=localhost \
    -keyout /etc/nginx/tls/privkey.pem -out /etc/nginx/tls/fullchain.pem
  nginx -c /app/proxy.conf
else
  caddy run --config /app/proxy.conf --adapter caddyfile &
fi
exec node /app/server.mjs

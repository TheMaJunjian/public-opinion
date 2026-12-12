ARG PROXY=caddy
FROM node:24-alpine AS runtime
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/
COPY packages/core/package.json packages/core/
COPY frontend/package.json frontend/
RUN npm ci --workspace=@gonglun/server --omit=dev --no-audit --no-fund

FROM caddy:2-alpine AS edge
FROM postgres:16-alpine AS caddy-stack
COPY --from=edge /usr/bin/caddy /usr/bin/
FROM postgres:16-alpine AS nginx-stack
RUN apk add --no-cache nginx openssl && nginx -v
FROM ${PROXY}-stack
COPY --from=runtime /usr/local/bin/node /usr/local/bin/
COPY --from=runtime /app/node_modules /app/node_modules
WORKDIR /app
COPY proxy.conf boot.sh server.mjs clients.mjs ./
ENV NODE_ENV=production TRUST_PROXY=1 GONGLUN_PUBLIC_ORIGIN=https://localhost
ENTRYPOINT ["/bin/sh", "/app/boot.sh"]

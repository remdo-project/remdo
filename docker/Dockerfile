ARG RENDER_GIT_COMMIT
ARG BUILD_REVISION=${RENDER_GIT_COMMIT}

###############################
# Builder: compile SPA assets #
###############################
FROM node:24.23-alpine AS builder

WORKDIR /app

# Enable the pinned package manager and install dependencies
RUN corepack enable

COPY \
  package.json \
  pnpm-lock.yaml \
  pnpm-workspace.yaml \
  tsconfig.json \
  vite.config.mts \
  ./

COPY src ./src
COPY config ./config
COPY patches ./patches
COPY public ./public
COPY tools ./tools

RUN attempt=1 \
  && until pnpm install --frozen-lockfile --prod; do \
    [ "$attempt" -ge 3 ] && exit 1; \
    rm -rf node_modules; \
    delay=$((attempt * 5)); \
    echo "pnpm install failed; retrying in ${delay}s"; \
    sleep "$delay"; \
    attempt=$((attempt + 1)); \
  done

RUN pnpm exec esbuild src/collaboration-server/main.ts --bundle --platform=node --target=node24 --format=esm \
    --banner:js="const require = process.getBuiltinModule('module').createRequire(import.meta.url);" --outfile=collaboration.mjs
RUN pnpm exec esbuild src/headless/editor-export-main.ts --bundle --platform=node --target=node24 --format=esm \
    --banner:js="const require = process.getBuiltinModule('module').createRequire(import.meta.url);" --outfile=editor-export.mjs

ARG BUILD_REVISION
# Declared only: RUN reads them from its environment. Naming the token in RUN
# would put it in Render's build log, which prints the expanded command.
ARG SENTRY_DSN
# hadolint ignore=DL3064
ARG SENTRY_AUTH_TOKEN
RUN BUILD_REVISION="${BUILD_REVISION}" NODE_ENV=production ./tools/env.sh --production pnpm run build

############################
# Python dependencies      #
############################
FROM python:3.15-alpine AS backend
COPY --from=ghcr.io/astral-sh/uv:0.13.10 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project --compile-bytecode

############################
# Production runtime       #
############################
FROM python:3.15-alpine AS runner
ENV DATA_DIR=/data DJANGO_SETTINGS_MODULE=remdo.settings
# Django settings require the hub port, and `docker exec` commands skip the
# entrypoint that derives it; entrypoint-env.sh still pins it for services.
ENV COLLAB_SERVER_PORT=4004
ENV PATH=/app/.venv/bin:/usr/local/bin:/usr/local/sbin:/usr/bin:/usr/sbin:/bin:/sbin
WORKDIR /app/backend
# hadolint ignore=DL3018
RUN apk add --no-cache caddy libstdc++ \
  && mkdir -p /data /etc/caddy /srv/remdo /usr/local/share/remdo
COPY --from=backend /app/.venv /app/.venv
COPY backend /app/backend
COPY content /app/content
COPY --from=builder /app/dist /srv/remdo
COPY --from=builder /app/dist/.vite/manifest.json /app/dist/.vite/manifest.json
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /app/collaboration.mjs /app/editor-export.mjs /app/
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/entrypoint.sh /entrypoint.sh
COPY tools/env.defaults.sh /usr/local/share/remdo/env.defaults.sh
COPY docker/entrypoint-env.sh /usr/local/share/remdo/entrypoint-env.sh
RUN chmod +x /entrypoint.sh
ARG BUILD_REVISION
ENV BUILD_REVISION=${BUILD_REVISION}
CMD ["/entrypoint.sh"]

# Production image for the web app (docs/DEPLOYMENT.md). Host-neutral: any
# platform that runs a container with a Postgres (pgvector) database.
#
#   docker build -t alp-web .
#   (CI adds --build-arg APP_VERSION=<package version> --build-arg GIT_SHA=<commit>)
#   docker run --env-file .env.production -p 3000:3000 alp-web
#
# Starting the container applies pending database migrations first (set
# RUN_MIGRATIONS=0 when the host runs `node scripts/migrate.mjs` as a separate
# release step), then serves on $PORT. It runs as the unprivileged `node` user
# and writes only to /tmp, so it works with a read-only root filesystem.

ARG NODE_IMAGE=node:22-bookworm-slim

# ── Build ────────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/web/package.json apps/web/
COPY evals/package.json evals/
RUN npm ci --no-audit --no-fund

COPY packages packages
COPY apps/web apps/web
COPY evals evals
RUN npm run build -w @alp/engine
# The Python runtime for coding exercises, pinned and sha256-checked (docs/SECURITY.md).
RUN npm run setup:python -w @alp/web
# No settings are read while building; the database client only needs a well-formed URL to load.
RUN DATABASE_URL=postgres://build:build@127.0.0.1:5432/build npm run build -w @alp/web

# ── Run ──────────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime
# Which release this is (docs/RELEASING.md): CI passes the package version and
# the commit; /api/health and the start-up log report them.
ARG APP_VERSION=dev
ARG GIT_SHA=
LABEL org.opencontainers.image.title="alp-web" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}"
ENV APP_VERSION=${APP_VERSION} \
    GIT_SHA=${GIT_SHA} \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PYTHON_WASI_DIR=/app/python \
    TMPDIR=/tmp
WORKDIR /app/apps/web

# The standalone server (Next.js traces the files it needs) and its static assets.
COPY --from=build /app/apps/web/.next/standalone/node_modules /app/node_modules
COPY --from=build /app/apps/web/.next/standalone/apps/web/server.js ./server.js
COPY --from=build /app/apps/web/.next/standalone/apps/web/package.json ./package.json
COPY --from=build /app/apps/web/.next/standalone/apps/web/.next ./.next
COPY --from=build /app/apps/web/.next/static ./.next/static
# Migrations on deploy: the SQL files, the runner and its two dependencies (plain JavaScript, no others).
COPY --from=build /app/apps/web/drizzle ./drizzle
COPY --from=build /app/apps/web/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=build /app/node_modules/drizzle-orm /app/node_modules/drizzle-orm
COPY --from=build /app/node_modules/postgres /app/node_modules/postgres
COPY --from=build /app/apps/web/.runtime/python /app/python

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "if [ \"${RUN_MIGRATIONS:-1}\" = 1 ]; then node scripts/migrate.mjs || exit 1; fi; exec node server.js"]

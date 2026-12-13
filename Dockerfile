# syntax=docker/dockerfile:1.7
#
# EVVora production image (Dec 13, 2026): a lean Node 22 server for AWS App Runner / ECS or Google
# Cloud Run, so the app, Postgres and Claude (Bedrock or Vertex) can all sit under one cloud BAA.
#
#   docker build -t evvora .                      # the web server (target "runner", the default)
#   docker build --target migrate -t evvora-migrate .
#
# Run the "migrate" image once per release (an ECS one-off task or a Cloud Run job) with
# DATABASE_URL set, then roll out the runner. The runner never migrates and never seeds: there is
# no demo reseed or admin reset anywhere in this image. Every secret (DATABASE_URL,
# DATA_ENCRYPTION_KEY, AI_PROVIDER and its credentials, CRON_SECRET, ...) comes from the platform's
# secret store at run time; none is baked in. Health check: GET /api/health.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:${NODE_VERSION}-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 BUILD_STANDALONE=1 NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# `next build` only: migrations need the database and run from the "migrate" image instead.
RUN npx next build

# One-off migration runner: the full toolchain plus the SQL under drizzle/.
FROM node:${NODE_VERSION}-bookworm-slim AS migrate
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY drizzle ./drizzle
COPY scripts/migrate.ts ./scripts/migrate.ts
COPY src ./src
USER node
CMD ["npx", "tsx", "scripts/migrate.ts"]

FROM node:${NODE_VERSION}-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0 EVVORA_ENV=production
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

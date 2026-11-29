# syntax=docker/dockerfile:1.7
# Pinned 2026-09-01 — update via: docker buildx imagetools inspect node:24-alpine
ARG NODE_VERSION=24-alpine@sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf

FROM node:${NODE_VERSION} AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/notifications/package.json packages/notifications/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/testing/package.json packages/testing/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps ./apps
COPY --from=deps /app/packages ./packages
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json turbo.json ./
COPY eslint.config.mjs prettier.config.mjs ./
COPY apps/web ./apps/web
COPY packages ./packages
# Next.js collects anonymous telemetry; disable in build
ENV NEXT_TELEMETRY_DISABLED=1
ENV STANDALONE=1
ENV NODE_ENV=production
RUN pnpm --filter @platform/web build

FROM node:${NODE_VERSION} AS runner
ARG COMMIT_SHA=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.revision=$COMMIT_SHA \
      org.opencontainers.image.created=$BUILD_DATE \
      org.opencontainers.image.version=$COMMIT_SHA \
      org.opencontainers.image.source="https://github.com/multi-tenant-platform"
ENV COMMIT_SHA=$COMMIT_SHA
ENV BUILD_DATE=$BUILD_DATE
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Standalone output traces production dependencies only; dev dependencies stay in the builder.
COPY --chown=appuser:appgroup --from=builder /app/apps/web/.next/standalone ./
COPY --chown=appuser:appgroup --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --chown=appuser:appgroup --from=builder /app/apps/web/public ./apps/web/public
# next/image and fetch caches live under .next/cache; the runtime user must own it.
RUN mkdir -p apps/web/.next/cache && chown -R appuser:appgroup apps/web/.next
USER appuser
EXPOSE 3000
# Liveness only: the route is served by the web process and does not depend on the API.
# Readiness (API dependency) is exposed at /api/health?ready=1 for orchestrators/probes.
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]

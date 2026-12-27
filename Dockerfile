# One image, two entry points: the web app (default) and the worker.
FROM node:24-alpine AS build
RUN npm install --global pnpm@10.28.2
WORKDIR /repo

# Install dependencies first so this layer is reused until a manifest changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/auth/package.json packages/auth/
COPY packages/db/package.json packages/db/
COPY packages/engine/package.json packages/engine/
COPY packages/notify/package.json packages/notify/
RUN pnpm install --frozen-lockfile

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM node:24-alpine AS runner
LABEL org.opencontainers.image.title="Vigía" \
      org.opencontainers.image.description="Self-hosted uptime monitor: web app and worker in one image" \
      org.opencontainers.image.source="https://github.com/RobertoRodriguezCarbonell/vigia" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    VIGIA_MIGRATIONS_DIR=/app/migrations
WORKDIR /app

COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /repo/apps/worker/dist ./worker
COPY --from=build --chown=node:node /repo/packages/db/drizzle ./migrations

USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

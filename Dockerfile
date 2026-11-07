FROM oven/bun:1-alpine AS build
WORKDIR /app

COPY package.json bun.lock ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --frozen-lockfile

COPY . .
RUN bun run --cwd web build

FROM oven/bun:1-alpine
WORKDIR /app

# A fresh, production-only install instead of copying the build stage's
# node_modules: that one carries Vite, Tailwind, TypeScript and the rest of
# the web app's build tooling, which the server never runs with. It only
# serves the web app's already-built static output.
COPY package.json bun.lock ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN bun install --production --frozen-lockfile

# @halolesson/shared is linked into node_modules as a symlink to this real
# path (workspace:* protocol), not copied by bun install, so the source has to
# exist here too, not just its package.json above.
COPY packages/shared packages/shared

COPY --from=build /app/server/src ./server/src
COPY --from=build /app/web/dist ./web/dist

# Everything the server stores (the database, linked Anki accounts and their
# downloaded collections) lives under /data, never in the image. Mount a
# folder or volume there; without one, Docker keeps an anonymous volume so
# the data still survives removing the container.
ENV DATA_DIR=/data \
    PORT=7246
RUN mkdir -p /data
VOLUME /data

EXPOSE 7246
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["bun", "run", "server/src/index.ts"]

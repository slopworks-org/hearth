# syntax=docker/dockerfile:1.7

# ---- deps: install dependencies (cacheable layer) ----
FROM oven/bun:1-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
# --ignore-scripts because the root `prepare` runs `lefthook install`, which
# needs git and a `.git`, neither of which exists in the container build.
RUN bun install --frozen-lockfile --ignore-scripts

# ---- builder: bundle frontend SPA + Monaco workers and compile AOT server binary ----
FROM deps AS builder
WORKDIR /app
COPY . .
RUN bun run build && \
    (bun build --compile --aot --minify server/index.ts --outfile /app/hearth || \
     bun build --compile --bytecode --minify server/index.ts --outfile /app/hearth)

# ---- runtime: minimal Alpine image with standalone binary & prebuilt client assets ----
FROM alpine:3.21 AS runtime
RUN apk add --no-cache libstdc++ libgcc ca-certificates && \
    addgroup -S hearth && adduser -S -G hearth hearth
WORKDIR /app
COPY --from=builder --chown=hearth:hearth /app/hearth /app/hearth
COPY --from=builder --chown=hearth:hearth /app/dist/client /app/dist/client
RUN mkdir -p /app/data && chown hearth:hearth /app/data
USER hearth
ENV NODE_ENV=production
ENV PORT=3100
ENV CLIENT_DIST_DIR=/app/dist/client
ENV DATA_DIR=/app/data
ENV DATABASE_PATH=/app/data/hearth.db
EXPOSE 3100
CMD ["/app/hearth"]

# syntax=docker/dockerfile:1

# ---- Build stage -----------------------------------------------------------
# Installs every dependency (dev included) and produces the Nitro node-server
# bundle in .output/. Build-time only; nothing from here ships in the image.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Runtime stage ---------------------------------------------------------
# Nitro bundles the application and its dependencies into .output (only Node
# builtins and tslib stay external), so no node_modules is needed at runtime.
FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    ORDERS_DB_PATH=/app/data/orders.sqlite

COPY --from=build /app/.output ./.output

# Persisted by the compose volume mounts; see docker-compose.yml.
RUN mkdir -p /app/data /app/backups

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]

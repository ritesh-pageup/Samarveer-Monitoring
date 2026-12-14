# syntax=docker/dockerfile:1
# Events consumer + sweepers (one instance). Build from the Monitoring folder:
#   docker build -f consumer/Dockerfile -t samarveer-monitoring-consumer .
#   docker run --env-file consumer/.env.production.local samarveer-monitoring-consumer

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY server-core/package.json server-core/package-lock.json ./server-core/
RUN cd server-core && npm ci --omit=dev --no-audit --no-fund
COPY consumer/package.json consumer/package-lock.json consumer/.npmrc ./consumer/
RUN cd consumer && npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps --chown=node:node /app ./
COPY --chown=node:node server-core/src ./server-core/src
COPY --chown=node:node consumer/worker.js consumer/lambda.js ./consumer/
USER node
WORKDIR /app/consumer
CMD ["node", "worker.js"]

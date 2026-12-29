# syntax=docker/dockerfile:1
# Admin panel + agent API (Next.js standalone server). Build from the Monitoring folder:
#   docker build -f admin-web/Dockerfile -t samarveer-monitoring-web .
# Run (configuration only through environment variables, see admin-web/.env.production.example):
#   docker run -p 3100:3100 --env-file admin-web/.env.production.local samarveer-monitoring-web

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY server-core/package.json server-core/package-lock.json ./server-core/
RUN cd server-core && npm ci --omit=dev --no-audit --no-fund
COPY admin-web/package.json admin-web/package-lock.json admin-web/.npmrc ./admin-web/
RUN cd admin-web && npm ci --no-audit --no-fund

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app ./
COPY server-core/src ./server-core/src
COPY admin-web ./admin-web
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
# Extra image origins for the security policy (dev stack: its MinIO); empty for production.
ARG CSP_EXTRA_SOURCES=""
ENV CSP_EXTRA_SOURCES=$CSP_EXTRA_SOURCES
RUN cd admin-web && npm run build
# Next bundles @monitoring/core (and pg) into the server, so the migration runner gets its own minimal copy:
# server-core's db.js + migrate.js and the locked pg version, nothing else.
RUN mkdir -p /migrate/server-core/src && cp server-core/src/db.js server-core/src/migrate.js /migrate/server-core/src/ \
 && cd /migrate/server-core \
 && node -e "const v=require('/app/server-core/node_modules/pg/package.json').version;require('fs').writeFileSync('package.json',JSON.stringify({name:'@monitoring/core',version:'0.0.0',type:'module',private:true,exports:{'./migrate':'./src/migrate.js'},dependencies:{pg:v}}))" \
 && npm install --omit=dev --no-audit --no-fund --no-package-lock

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
# Marks the deployed image: only here may a production server run the background worker (see instrumentation.js).
ENV MONITORING_CONTAINER=1
# Standalone output keeps the folder layout relative to outputFileTracingRoot (the Monitoring folder).
COPY --from=build --chown=node:node /app/admin-web/.next/standalone ./
COPY --from=build --chown=node:node /app/admin-web/.next/static ./admin-web/.next/static
COPY --from=build --chown=node:node /app/admin-web/public ./admin-web/public
# Migrations + runner, so the same image can run: docker run ... node scripts/migrate.mjs --check
COPY --from=build --chown=node:node /app/admin-web/db ./admin-web/db
COPY --from=build --chown=node:node /app/admin-web/scripts/migrate.mjs ./admin-web/scripts/migrate.mjs
COPY --from=build --chown=node:node /migrate/server-core ./migrate-core
RUN mkdir -p admin-web/node_modules/@monitoring && ln -s /app/migrate-core admin-web/node_modules/@monitoring/core
USER node
WORKDIR /app/admin-web
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

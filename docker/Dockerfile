# Image of hangover (docs/06-cicd.md, Build). Build context is the repository root:
#   docker build -f docker/Dockerfile --build-arg NODE_VERSION="$(cat .node-version)" .
ARG NODE_VERSION=26.12

FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY shared/ shared/
COPY server/ server/
COPY web/ web/
RUN npm run build

FROM node:${NODE_VERSION}-slim
ARG APP_VERSION=0.0.0-dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data
WORKDIR /app
# The bundles need no node_modules; /data is the only writable path (read-only container).
COPY --from=build /app/server/dist/ server/dist/
COPY --from=build /app/web/dist/ web/dist/
RUN mkdir /data && chown node:node /data
# User node has UID 1000, the owner of the data folder on the server.
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/dist/main.js"]

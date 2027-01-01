# Builds any Node service in services/<SERVICE> from the monorepo root:
#   docker build -f infra/docker/node-service.Dockerfile --build-arg SERVICE=payment .

FROM node:26-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install --global pnpm@12.29.0
WORKDIR /repo

FROM base AS build
ARG SERVICE
# Copy only manifests first, so dependency installs are cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/eslint-config/package.json packages/eslint-config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/node-kit/package.json packages/node-kit/
COPY services/${SERVICE}/package.json services/${SERVICE}/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@dashly/${SERVICE}..."

COPY packages/tsconfig packages/tsconfig
COPY packages/contracts packages/contracts
COPY packages/node-kit packages/node-kit
COPY services/${SERVICE} services/${SERVICE}
RUN pnpm --filter "@dashly/${SERVICE}..." build
# Gather the service, its production dependencies and the built workspace packages.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter "@dashly/${SERVICE}" deploy --prod --legacy /out

FROM node:26-alpine AS runtime
# Shown by /health/ready and on traces; CI passes the commit it built.
ARG VERSION=dev
ENV NODE_ENV=production SERVICE_VERSION=${VERSION}
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Services that store uploads mount a volume here. Creating the folder owned by
# the app user makes Docker give a new volume the same owner, so the app can write to it.
RUN mkdir -p /app/media && chown 1000:1000 /app/media
# The image's "node" user, by number so Kubernetes can check runAsNonRoot.
USER 1000:1000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "--import", "./dist/instrumentation.js", "dist/main.js"]

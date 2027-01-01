# Builds the Dashly web app from the monorepo root:
#   docker build -f apps/web/Dockerfile -t dashly-web:dev .
# Settings such as GATEWAY_URL and NEXT_PUBLIC_WS_URL are read when the server
# runs, so the same image works in every environment.

FROM node:26-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
# Corepack no longer ships with Node, so install the pinned pnpm with npm.
RUN npm install --global pnpm@12.29.0
WORKDIR /repo

FROM base AS build
# Copy only manifests first, so the install layer is cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@dashly/web..."

COPY packages/tsconfig packages/tsconfig
COPY apps/web apps/web
# next/font downloads the Google fonts here and bundles them, so the running
# site never calls Google.
RUN pnpm --filter @dashly/web build

FROM node:26-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone output keeps the monorepo layout, with the server in apps/web.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
# Standalone output leaves out the public folder (demo photos), so copy it next to the server.
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
# The image's "node" user, by number so Kubernetes can check runAsNonRoot.
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/icon.svg').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]

# Builds a Go service in services/<SERVICE> from the monorepo root:
#   docker build -f infra/docker/go-service.Dockerfile --build-arg SERVICE=order .
# The auth service also needs the demo seed file, so build it with --target auth.

FROM golang:1.27-alpine AS build
ARG SERVICE
# Shown by /health/ready and on traces; CI passes the commit it built.
ARG VERSION=dev
WORKDIR /repo
ENV CGO_ENABLED=0 GOWORK=off

# Download modules first so they are cached until go.mod/go.sum change.
COPY packages/contracts/go.mod packages/contracts/go.sum packages/contracts/
COPY packages/go-kit/go.mod packages/go-kit/go.sum packages/go-kit/
COPY services/${SERVICE}/go.mod services/${SERVICE}/go.sum services/${SERVICE}/
RUN --mount=type=cache,target=/go/pkg/mod cd services/${SERVICE} && go mod download

COPY packages/contracts packages/contracts
COPY packages/go-kit packages/go-kit
COPY services/${SERVICE} services/${SERVICE}
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    cd services/${SERVICE} && go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/service ./cmd/${SERVICE}

# Distroless: no shell, no package manager, runs as a non-root user.
FROM gcr.io/distroless/static-debian13:nonroot AS base
COPY --from=build /out/service /app/service
# The distroless "nonroot" user, by number so Kubernetes can check runAsNonRoot.
USER 65532:65532
# There is no curl in the image, so the binary checks its own /health/live.
# Kubernetes ignores this and uses the probes in its manifests instead.
HEALTHCHECK --interval=5s --timeout=3s --retries=20 CMD ["/app/service", "healthcheck"]
ENTRYPOINT ["/app/service"]

# Auth seeds the demo accounts from the shared seed file when SEED_DEMO_DATA=true.
FROM base AS auth
COPY seed/demo-data.json /app/seed/demo-data.json
ENV SEED_FILE=/app/seed/demo-data.json

# The default stage, used by every other Go service.
FROM base AS service

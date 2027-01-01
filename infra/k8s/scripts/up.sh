#!/usr/bin/env bash
# Builds every Dashly image, loads it into a local kind cluster and deploys the
# local overlay. Safe to run again: it reuses the cluster and re-applies.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
K8S="$ROOT/infra/k8s"
CLUSTER=dashly
# Shown by each service's health check; "dev" outside a git checkout.
VERSION="$(git rev-parse --short HEAD 2>/dev/null || echo dev)"
OVERLAY="$K8S/overlays/local"

cd "$ROOT"

for f in secrets.env postgres.env; do
  if [[ ! -f "$OVERLAY/$f" ]]; then
    cp "$OVERLAY/$f.example" "$OVERLAY/$f"
    echo "Created $OVERLAY/$f from the example (local development values)."
  fi
done

if ! kind get clusters | grep -qx "$CLUSTER"; then
  kind create cluster --config "$K8S/kind-config.yaml"
fi

echo "Building images..."
for svc in gateway restaurant payment notification; do
  docker build -q -f infra/docker/node-service.Dockerfile --build-arg SERVICE="$svc" --build-arg VERSION="$VERSION" -t "dashly/$svc:dev" .
done
# The "auth" stage adds the demo seed file; every other Go service uses the default stage.
docker build -q -f infra/docker/go-service.Dockerfile --target auth --build-arg SERVICE=auth --build-arg VERSION="$VERSION" -t dashly/auth:dev .
docker build -q -f infra/docker/go-service.Dockerfile --build-arg SERVICE=order --build-arg VERSION="$VERSION" -t dashly/order:dev .
docker build -q -f services/delivery/Dockerfile --build-arg VERSION="$VERSION" -t dashly/delivery:dev .
docker build -q -f apps/web/Dockerfile -t dashly/web:dev .

echo "Loading images into kind..."
kind load docker-image --name "$CLUSTER" \
  dashly/gateway:dev dashly/auth:dev dashly/restaurant:dev dashly/order:dev \
  dashly/payment:dev dashly/delivery:dev dashly/notification:dev dashly/web:dev

# The config files are shared with Docker Compose and live outside the
# kustomize folder, which needs the relaxed load restrictor.
kubectl kustomize --load-restrictor LoadRestrictionsNone "$OVERLAY" | kubectl apply -f -

# Images keep the same :dev tag between builds, so restart the apps to pick up
# what was just loaded.
APPS="auth restaurant order payment delivery notification gateway courier-simulator web"
for d in $APPS; do
  kubectl -n dashly rollout restart "deployment/$d" >/dev/null
done

echo "Waiting for pods to become ready..."
kubectl -n dashly rollout status statefulset/postgres --timeout=180s
kubectl -n dashly rollout status statefulset/rabbitmq --timeout=180s
for d in $APPS; do
  kubectl -n dashly rollout status "deployment/$d" --timeout=300s
done

cat <<MSG

Dashly is running on kind:
  Web app   http://localhost:8300
  Gateway   http://localhost:8380/api/docs
  Grafana   http://localhost:8301
  Jaeger    http://localhost:8686
MSG

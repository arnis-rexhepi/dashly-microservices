# Kubernetes

The whole platform on a local [kind](https://kind.sigs.k8s.io) cluster, with the same config
files Docker Compose uses.

```bash
make k8s-up    # build images, create the cluster, deploy, wait until every pod is ready
make k8s-down  # delete the cluster
```

| What    | Where                          |
| ------- | ------------------------------ |
| Web app | http://localhost:8300          |
| Gateway | http://localhost:8380/api/docs |
| Grafana | http://localhost:8301          |
| Jaeger  | http://localhost:8686          |

These ports differ from Docker Compose's, so both can run at once if Docker has enough memory
for two copies of the platform.

## Layout

- `base/`: everything that is the same in every environment. One file per app (Deployment +
  Service with probes, resource limits and a locked-down security context), the infrastructure,
  the `dashly-config` ConfigMap (built from `infra/env/services.env`, which Docker Compose reads
  too) and a network policy. Images have no tag here.
- `overlays/local/`: what only makes sense on a laptop: the `:dev` image tags (`images:`),
  secrets generated from `secrets.env` and `postgres.env` (created from the `.example` files on
  first run, never committed), demo data and plain-HTTP cookies (`local-settings.yaml`), the
  courier bots (settings in `infra/env/courier-simulator.env`, shared with Compose) and NodePorts
  for the ports above.
- `scripts/`: `up.sh` and `down.sh`, called by the Makefile.

## Secrets

Only passwords and keys are secret values. Each Deployment reads the password it needs into an
environment variable and builds its URL from it, for example
`postgres://auth:$(DB_PASSWORD)@postgres:5432/auth`. The database passwords come from
`postgres.env` (the same values Postgres creates the logins with) and the RabbitMQ password from
`secrets.env`, so each password is written once. Because the password ends up inside a URL, use
one without characters that need escaping there (`@ : / ? #`).

Keep `secrets.env` in step with `secrets.env.example` when new keys are added.

## Metrics

Prometheus in the cluster does not scrape Services, because a Service sends each scrape to a
different replica. It uses `infra/prometheus/prometheus.k8s.yml`, which asks the Kubernetes API
for pods (a ServiceAccount with a Role that may only read pods in the `dashly` namespace) and
scrapes every pod annotated with `prometheus.io/scrape: 'true'` on its `prometheus.io/port`.
Docker Compose keeps its own `infra/prometheus/prometheus.yml`; both share `alerts.yml`.

## Uploaded photos

The restaurant service keeps partner photos on a 2Gi PersistentVolumeClaim (`restaurant-media`)
mounted at `/app/media`. A `ReadWriteOnce` volume belongs to one pod, so the service runs one
replica and restarts with the `Recreate` strategy. To scale it out, store the photos in shared
object storage (S3-compatible) instead, behind the service's `MediaStorage` interface.

## Autoscaling

The order service has a HorizontalPodAutoscaler (2 to 6 pods at 70% CPU) and a
PodDisruptionBudget. The autoscaler reads CPU from metrics-server, which kind does not include,
so on kind it shows `<unknown>` and stays at 2 pods. Install
[metrics-server](https://github.com/kubernetes-sigs/metrics-server) in the cluster to see it
scale.

To try the end-to-end test against the cluster:

```bash
E2E_GATEWAY_URL=http://localhost:8380 pnpm test:e2e
```

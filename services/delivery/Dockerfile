# The delivery service and the courier simulator share this image.
# Build from the repository root:
#   docker build -f services/delivery/Dockerfile -t dashly-delivery:dev .
# The service runs migrations, then serves the API on $PORT (`python -m delivery`).
# The simulator runs with `python -m delivery.simulator`.

FROM ghcr.io/astral-sh/uv:0.13 AS uv

FROM python:3.15-slim AS build
COPY --from=uv /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
# Dependencies first, so they stay cached until the lockfile changes.
COPY services/delivery/pyproject.toml services/delivery/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project
COPY services/delivery/alembic.ini ./
COPY services/delivery/migrations ./migrations
COPY services/delivery/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev

FROM python:3.15-slim AS runtime
# Shown by /health/ready and on traces; CI passes the commit it built.
ARG VERSION=dev
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home app
WORKDIR /app
COPY --from=build --chown=app:app /app /app
COPY --chown=app:app packages/contracts/schemas /app/contracts/schemas
COPY --chown=app:app seed/demo-data.json /app/seed/demo-data.json
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    SERVICE_VERSION=${VERSION} \
    CONTRACTS_DIR=/app/contracts/schemas \
    SIMULATOR_SEED_FILE=/app/seed/demo-data.json
# A numeric id, so Kubernetes can check runAsNonRoot without reading /etc/passwd.
USER 10001:10001
EXPOSE 8085
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD ["python", "-m", "delivery.healthcheck"]
CMD ["python", "-m", "delivery"]

"""Starts the delivery service: `python -m delivery`.

Order matters: logging, then tracing (so every client gets instrumented), then
migrations, then the HTTP server.
"""

import uvicorn

from delivery.config import get_settings
from delivery.logging import configure_logging, get_logger
from delivery.migrate import upgrade_to_head
from delivery.telemetry import shutdown_telemetry, start_telemetry


def main() -> None:
    """Runs migrations and serves the API until SIGTERM or SIGINT."""
    settings = get_settings()
    configure_logging(settings.service_name, settings.log_level)
    start_telemetry(settings.service_name, settings.service_version, settings.otel_exporter_otlp_endpoint)
    log = get_logger("delivery")

    log.info("applying database migrations")
    upgrade_to_head(settings.database_url)

    from delivery.main import create_app  # noqa: PLC0415 - imported after tracing starts

    try:
        uvicorn.run(
            create_app(settings),
            host="0.0.0.0",  # noqa: S104 - the container must accept connections from the network
            port=settings.port,
            log_config=None,
            proxy_headers=True,
            timeout_graceful_shutdown=15,
        )
    finally:
        shutdown_telemetry()


if __name__ == "__main__":
    main()

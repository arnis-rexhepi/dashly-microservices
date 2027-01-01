"""Container health check: `python -m delivery.healthcheck`.

Exits 0 when the API answers on /health/live. The simulator runs from the same image
without an HTTP server and without PORT, so there is nothing to check and it passes.
"""

import os
import sys
import urllib.request


def main() -> int:
    """Returns the process exit code."""
    port = os.environ.get("PORT")
    if not port:
        return 0
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{int(port)}/health/live", timeout=2) as response:
            return 0 if response.status == 200 else 1
    except OSError, ValueError:
        return 1


if __name__ == "__main__":
    sys.exit(main())

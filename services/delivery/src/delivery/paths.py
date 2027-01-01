"""Finds files that live elsewhere in the monorepo when running from source."""

from pathlib import Path


def find_upwards(*parts: str) -> Path:
    """Returns the first `<parent>/<parts>` that exists above this file.

    Running from the repo, this finds shared files such as the event schemas.
    In the Docker image the folder tree is shallower and the files are copied
    elsewhere (set by environment variables), so it just returns a relative path.
    """
    for parent in Path(__file__).resolve().parents:
        candidate = parent.joinpath(*parts)
        if candidate.exists():
            return candidate
    return Path(*parts)

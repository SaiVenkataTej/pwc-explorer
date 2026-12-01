"""Central configuration and immutable filesystem/API constants."""

from __future__ import annotations

import os
import re
from pathlib import Path

BASE_DIR: Path = Path(__file__).resolve().parent.parent
DATA_DIR: Path = BASE_DIR / "data"
SEED_DIR: Path = DATA_DIR / "seed"
DB_PATH: Path = DATA_DIR / "pwc_explorer.db"
FRONTEND_DIST_DIR: Path = BASE_DIR / "frontend" / "dist"

SEED_TAXONOMY_CSV: Path = SEED_DIR / "pwc_deep_taxonomy.csv"
SEED_METHODS_CSV: Path = SEED_DIR / "pwc_methods_catalog.csv"
SEED_TASK_METHODS_JSON: Path = SEED_DIR / "pwc_task_methods.json"
SEED_TASK_DEEP_JSON: Path = SEED_DIR / "pwc_task_deep_data.json"

# Hardcoded immutable upstream API origin (prevents SSRF)
PWC_API_ORIGIN: str = "https://paperswithcode.co"
PWC_API_BASE: str = "https://paperswithcode.co/api/v1"
PWC_ALLOWED_HOSTS: frozenset[str] = frozenset({"paperswithcode.co"})
PWC_USER_AGENT: str = "PWC-Explorer/3.0 (Security-Hardened Local Observatory)"

# Strict validation bounds
SLUG_REGEX: str = r"^[a-zA-Z0-9_-]{1,80}$"
SLUG_PATTERN: re.Pattern[str] = re.compile(SLUG_REGEX)
AREA_REGEX: str = r"^[a-zA-Z0-9 &_-]{1,60}$"
SEARCH_MAX_LEN: int = 120
MAX_UPSTREAM_BYTES: int = 8 * 1024 * 1024  # 8 MB cap per upstream response
UPSTREAM_CONNECT_TIMEOUT: float = 4.0
UPSTREAM_READ_TIMEOUT: float = 12.0
PAPERS_CACHE_TTL_SECONDS: int = 900

TRUSTED_APP_HOSTS: list[str] = ["127.0.0.1", "localhost", "[::1]", "testserver"]
LOCAL_ORIGINS: frozenset[str] = frozenset({"127.0.0.1", "localhost", "::1"})


def get_trusted_hosts() -> list[str]:
    """Return allowed Host headers, extending local defaults with configured cloud hostnames."""
    hosts = list(TRUSTED_APP_HOSTS)

    def _add(entry: str | None) -> None:
        val = (entry or "").strip().lower()
        if val and val not in hosts:
            hosts.append(val)

    for raw in os.environ.get("PWC_ALLOWED_HOSTS", "").split(","):
        _add(raw)

    _add(os.environ.get("RENDER_EXTERNAL_HOSTNAME"))
    _add(os.environ.get("RAILWAY_PUBLIC_DOMAIN"))
    _add(os.environ.get("SPACE_HOST"))

    fly_app = (os.environ.get("FLY_APP_NAME") or "").strip().lower()
    if fly_app:
        _add(f"{fly_app}.fly.dev")

    if os.environ.get("K_SERVICE"):
        _add("*.run.app")
        _add("*.a.run.app")

    return hosts


def is_trust_proxy_enabled() -> bool:
    """Enable forwarded client IP extraction only behind known cloud proxies or explicit opt-in."""
    if os.environ.get("PWC_TRUST_PROXY", "").strip().lower() in {"1", "true", "yes"}:
        return True
    return any(
        os.environ.get(var)
        for var in ("RENDER", "K_SERVICE", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME", "SPACE_HOST")
    )


def ensure_within_dir(target: Path, parent: Path) -> Path:
    """Resolve `target` and verify it cannot escape `parent` via traversal or symlinks."""
    resolved_parent = parent.resolve()
    resolved_target = target.resolve()
    if not resolved_target.is_relative_to(resolved_parent):
        raise ValueError(f"Unsafe path outside allowed directory: {target}")
    return resolved_target

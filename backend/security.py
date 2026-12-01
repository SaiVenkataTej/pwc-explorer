"""Security controls: CSP headers, CSRF verification, rate limiting, URL & CSV sanitization."""

from __future__ import annotations

import ipaddress
import re
import threading
import time
from collections import defaultdict, deque
from urllib.parse import urlsplit, urlunsplit

from fastapi import HTTPException, Request, status
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from backend.config import LOCAL_ORIGINS, PWC_API_ORIGIN, get_trusted_hosts

_SAFE_REL_PATH_RE = re.compile(r"^/[a-zA-Z0-9_./-]{1,180}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_CSV_DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")

CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "frame-ancestors 'none'; "
    "form-action 'self';"
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach defensive browser security headers to every HTTP response."""

    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP_POLICY
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
        )
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response


def _host_matches_allowed(hostname: str) -> bool:
    """Check whether an Origin/Referer hostname matches local or configured deployment hosts."""
    if hostname in LOCAL_ORIGINS:
        return True
    for pattern in get_trusted_hosts():
        if pattern.startswith("*."):
            suffix = pattern[1:]  # ".example.com"
            if hostname.endswith(suffix) and len(hostname) > len(suffix):
                return True
        elif hostname == pattern:
            return True
    return False


def verify_csrf_request(request: Request) -> None:
    """Enforce custom anti-CSRF header and same-origin host checks on mutations."""
    requested_with = request.headers.get("x-requested-with", "")
    if requested_with != "pwc-explorer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid anti-CSRF header.",
        )

    for header_name in ("origin", "referer"):
        raw = request.headers.get(header_name)
        if not raw:
            continue
        parsed = urlsplit(raw)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in {"http", "https"} or not _host_matches_allowed(host):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin mutation request rejected.",
            )


def sanitize_text(raw: object, max_length: int = 2500) -> str:
    """Strip dangerous control characters and cap text length."""
    if raw is None:
        return ""
    text = str(raw)
    text = _CONTROL_CHARS_RE.sub("", text)
    return text[:max_length]


def sanitize_csv_cell(value: object) -> str:
    """Neutralize spreadsheet formula injection (=, +, -, @, tab, newline)."""
    if value is None:
        return ""
    text = sanitize_text(value, max_length=2000)
    stripped = text.lstrip(" ")
    if text.startswith(_CSV_DANGEROUS_PREFIXES) or stripped.startswith(_CSV_DANGEROUS_PREFIXES):
        return "'" + text
    return text


def _is_private_or_local_host(hostname: str) -> bool:
    """Return True if hostname is localhost or resolves literally to non-public IP."""
    lowered = hostname.lower().strip(".")
    if lowered in {"localhost", "localhost.localdomain"} or lowered.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(lowered)
        return (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        )
    except ValueError:
        return False


def sanitize_external_url(raw: object) -> str | None:
    """Allow only safe relative PWC paths or validated public HTTPS URLs."""
    if raw is None:
        return None
    candidate = str(raw).strip()
    if not candidate or len(candidate) > 600:
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in candidate) or "\\" in candidate:
        return None

    if candidate.startswith("/"):
        if candidate.startswith("//") or ".." in candidate:
            return None
        if not _SAFE_REL_PATH_RE.match(candidate):
            return None
        return f"{PWC_API_ORIGIN}{candidate}"

    parsed = urlsplit(candidate)
    if parsed.scheme.lower() != "https":
        return None
    if not parsed.netloc or parsed.username is not None or parsed.password is not None:
        return None
    hostname = parsed.hostname or ""
    if not hostname or _is_private_or_local_host(hostname):
        return None
    return urlunsplit(("https", parsed.netloc, parsed.path, parsed.query, ""))


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter per client IP and bucket."""

    def __init__(self) -> None:
        self._buckets: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key_bucket: str, client_id: str, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        bucket_key = (key_bucket, client_id)
        with self._lock:
            dq = self._buckets[bucket_key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= max_requests:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded. Please wait before retrying.",
                    headers={"Retry-After": str(retry_after)},
                )
            dq.append(now)

    def reset(self) -> None:
        """Clear recorded windows (intended for isolated test suites)."""
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()

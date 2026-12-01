"""Structured JSON logging, per-request DB query instrumentation, and rolling latency metrics."""

from __future__ import annotations

import contextvars
import json
import logging
import math
import re
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

_REQUEST_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")

_request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
_db_stats_var: contextvars.ContextVar[dict[str, float | int] | None] = contextvars.ContextVar(
    "db_stats", default=None
)


class JsonLogFormatter(logging.Formatter):
    """Render log records as single-line JSON with request correlation metadata."""

    _RESERVED = {
        "name",
        "msg",
        "args",
        "levelname",
        "levelno",
        "pathname",
        "filename",
        "module",
        "exc_info",
        "exc_text",
        "stack_info",
        "lineno",
        "funcName",
        "created",
        "msecs",
        "relativeCreated",
        "thread",
        "threadName",
        "processName",
        "process",
        "message",
        "asctime",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(
                timespec="milliseconds"
            ),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", _request_id_var.get()),
            "message": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key not in self._RESERVED and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(level: int = logging.INFO) -> logging.Logger:
    """Configure the `pwc_explorer` structured JSON logger idempotently."""
    logger = logging.getLogger("pwc_explorer")
    logger.setLevel(level)
    if not any(isinstance(getattr(h, "formatter", None), JsonLogFormatter) for h in logger.handlers):
        handler = logging.StreamHandler()
        handler.setFormatter(JsonLogFormatter())
        logger.addHandler(handler)
    logger.propagate = False
    return logger


logger = configure_logging()


def get_request_id() -> str:
    return _request_id_var.get()


def record_db_query(elapsed_ms: float, sql: str = "") -> None:
    """Accumulate per-request DB timing and log unusually slow SQLite queries."""
    stats = _db_stats_var.get()
    if stats is not None:
        stats["queries"] = int(stats["queries"]) + 1
        stats["db_ms"] = float(stats["db_ms"]) + elapsed_ms
    if elapsed_ms >= 50.0:
        logger.warning(
            "slow_db_query",
            extra={
                "event": "slow_db_query",
                "db_query_ms": round(elapsed_ms, 3),
                "sql_preview": " ".join(sql.split())[:140],
            },
        )


class MetricsRegistry:
    """Thread-safe rolling window performance & error counters per endpoint."""

    def __init__(self, max_samples_per_route: int = 200) -> None:
        self._max_samples = max_samples_per_route
        self._lock = threading.Lock()
        self._routes: dict[str, dict[str, Any]] = defaultdict(
            lambda: {
                "count": 0,
                "errors": 0,
                "total_ms": 0.0,
                "max_ms": 0.0,
                "db_queries_total": 0,
                "db_ms_total": 0.0,
                "samples": deque(maxlen=self._max_samples),
            }
        )

    def record(
        self,
        route_key: str,
        duration_ms: float,
        status_code: int,
        db_queries: int,
        db_ms: float,
    ) -> None:
        with self._lock:
            entry = self._routes[route_key]
            entry["count"] += 1
            if status_code >= 500:
                entry["errors"] += 1
            entry["total_ms"] += duration_ms
            if duration_ms > entry["max_ms"]:
                entry["max_ms"] = duration_ms
            entry["db_queries_total"] += db_queries
            entry["db_ms_total"] += db_ms
            entry["samples"].append(duration_ms)

    def snapshot(self) -> list[dict[str, Any]]:
        with self._lock:
            results: list[dict[str, Any]] = []
            for route_key, entry in sorted(self._routes.items()):
                count = entry["count"] or 1
                sorted_samples = sorted(entry["samples"])
                p95_idx = min(len(sorted_samples) - 1, max(0, math.ceil(0.95 * len(sorted_samples)) - 1))
                p95_ms = sorted_samples[p95_idx] if sorted_samples else 0.0
                results.append(
                    {
                        "route": route_key,
                        "requests": entry["count"],
                        "errors": entry["errors"],
                        "avg_ms": round(entry["total_ms"] / count, 3),
                        "p95_ms": round(p95_ms, 3),
                        "max_ms": round(entry["max_ms"], 3),
                        "avg_db_queries": round(entry["db_queries_total"] / count, 2),
                        "avg_db_ms": round(entry["db_ms_total"] / count, 3),
                    }
                )
            return results

    def reset(self) -> None:
        with self._lock:
            self._routes.clear()


metrics_registry = MetricsRegistry()


class ObservabilityMiddleware(BaseHTTPMiddleware):
    """Attach correlation ID, measure HTTP/DB latency, and emit structured access logs."""

    async def dispatch(self, request: Request, call_next) -> Response:
        incoming_id = request.headers.get("x-request-id", "").strip()
        req_id = incoming_id if _REQUEST_ID_RE.match(incoming_id) else uuid.uuid4().hex[:12]

        req_token = _request_id_var.set(req_id)
        stats: dict[str, float | int] = {"queries": 0, "db_ms": 0.0}
        db_token = _db_stats_var.set(stats)
        t0 = time.perf_counter()
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
        finally:
            total_ms = (time.perf_counter() - t0) * 1000.0
            db_queries = int(stats["queries"])
            db_ms = float(stats["db_ms"])
            route_obj = request.scope.get("route")
            route_path = getattr(route_obj, "path", None) or request.url.path
            route_key = f"{request.method} {route_path}"

            if request.url.path.startswith("/api/"):
                metrics_registry.record(route_key, total_ms, status_code, db_queries, db_ms)
                log_fn = logger.warning if (status_code >= 400 or total_ms >= 250.0) else logger.info
                log_fn(
                    "http_request",
                    extra={
                        "event": "http_request",
                        "request_id": req_id,
                        "method": request.method,
                        "path": request.url.path,
                        "route": route_path,
                        "status_code": status_code,
                        "duration_ms": round(total_ms, 3),
                        "db_queries": db_queries,
                        "db_ms": round(db_ms, 3),
                    },
                )

            _db_stats_var.reset(db_token)
            _request_id_var.reset(req_token)

        response.headers["X-Request-ID"] = req_id
        response.headers["X-Process-Time-Ms"] = f"{total_ms:.2f}"
        response.headers["X-DB-Time-Ms"] = f"{db_ms:.2f}"
        response.headers["X-DB-Queries"] = str(db_queries)
        return response

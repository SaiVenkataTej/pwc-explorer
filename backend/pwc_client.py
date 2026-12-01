"""SSRF-hardened async client for paperswithcode.co/api/v1 with retry and failure handling."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import time
from typing import Any

import httpx

from backend.config import (
    MAX_UPSTREAM_BYTES,
    PAPERS_CACHE_TTL_SECONDS,
    PWC_API_BASE,
    PWC_USER_AGENT,
    SLUG_PATTERN,
    UPSTREAM_CONNECT_TIMEOUT,
    UPSTREAM_READ_TIMEOUT,
)
from backend.observability import logger
from backend.schemas import PaperSummary
from backend.security import sanitize_external_url, sanitize_text

_sync_lock = asyncio.Lock()

MAX_UPSTREAM_RETRIES: int = 2
RETRY_BASE_DELAY_SECONDS: float = 0.25
_RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 502, 503, 504})


class UpstreamError(RuntimeError):
    """Raised when the upstream Papers With Code API fails or violates safety bounds."""


class UpstreamTimeoutError(UpstreamError):
    """Raised when upstream requests exhaust timeouts across retries."""


class SyncConflictError(UpstreamError):
    """Raised when a live sync is already in progress."""


def _safe_nonneg_int(raw: object, default: int = 0) -> int:
    """Coerce untrusted upstream numeric field safely without crashing on malformed strings."""
    if raw is None or isinstance(raw, bool):
        return default
    try:
        return max(0, int(float(str(raw).strip())))
    except (ValueError, TypeError):
        return default


async def _safe_get_json(
    client: httpx.AsyncClient,
    rel_path: str,
    params: dict[str, str | int] | None = None,
) -> dict[str, Any]:
    """Perform a strictly validated HTTPS GET with bounded retries on transient failures."""
    if not rel_path.startswith("/") or rel_path.startswith("//") or ".." in rel_path or "@" in rel_path:
        raise UpstreamError("Rejected invalid upstream API path.")

    target_url = f"{PWC_API_BASE}{rel_path}"
    last_exc: UpstreamError | None = None

    for attempt in range(MAX_UPSTREAM_RETRIES + 1):
        t0 = time.perf_counter()
        try:
            async with client.stream("GET", target_url, params=params) as resp:
                if resp.status_code in _RETRYABLE_STATUS_CODES and attempt < MAX_UPSTREAM_RETRIES:
                    delay = RETRY_BASE_DELAY_SECONDS * (2**attempt)
                    logger.warning(
                        "upstream_retry",
                        extra={
                            "event": "upstream_retry",
                            "path": rel_path,
                            "status_code": resp.status_code,
                            "attempt": attempt + 1,
                            "backoff_s": delay,
                        },
                    )
                    await asyncio.sleep(delay)
                    continue

                if resp.status_code != 200:
                    raise UpstreamError(f"Upstream API returned HTTP {resp.status_code}")

                content_length = resp.headers.get("content-length")
                if content_length and content_length.isdigit() and int(content_length) > MAX_UPSTREAM_BYTES:
                    raise UpstreamError("Upstream response exceeds maximum byte cap.")

                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_UPSTREAM_BYTES:
                        raise UpstreamError("Upstream response exceeded streaming byte cap.")
                    chunks.append(chunk)

        except httpx.TimeoutException as exc:
            last_exc = UpstreamTimeoutError(
                f"Timeout contacting Papers With Code: {type(exc).__name__}"
            )
            if attempt < MAX_UPSTREAM_RETRIES:
                delay = RETRY_BASE_DELAY_SECONDS * (2**attempt)
                logger.warning(
                    "upstream_retry",
                    extra={
                        "event": "upstream_retry",
                        "path": rel_path,
                        "error_type": type(exc).__name__,
                        "attempt": attempt + 1,
                        "backoff_s": delay,
                    },
                )
                await asyncio.sleep(delay)
                continue
            raise last_exc from exc
        except httpx.ConnectError as exc:
            last_exc = UpstreamError(f"Connection error contacting Papers With Code: {type(exc).__name__}")
            if attempt < MAX_UPSTREAM_RETRIES:
                delay = RETRY_BASE_DELAY_SECONDS * (2**attempt)
                logger.warning(
                    "upstream_retry",
                    extra={
                        "event": "upstream_retry",
                        "path": rel_path,
                        "error_type": type(exc).__name__,
                        "attempt": attempt + 1,
                        "backoff_s": delay,
                    },
                )
                await asyncio.sleep(delay)
                continue
            raise last_exc from exc
        except httpx.HTTPError as exc:
            raise UpstreamError(f"Network error contacting Papers With Code: {type(exc).__name__}") from exc

        try:
            data = json.loads(b"".join(chunks))
        except (ValueError, UnicodeDecodeError) as exc:
            raise UpstreamError("Upstream returned invalid JSON.") from exc

        if not isinstance(data, dict):
            raise UpstreamError("Unexpected upstream JSON root structure.")

        logger.info(
            "upstream_call",
            extra={
                "event": "upstream_call",
                "path": rel_path,
                "duration_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "bytes": total,
            },
        )
        return data

    raise last_exc or UpstreamError("Upstream request failed after retries.")


def _build_client() -> httpx.AsyncClient:
    """Create hardened httpx client: TLS verify on, redirects disabled, tight timeouts."""
    return httpx.AsyncClient(
        headers={"Accept": "application/json", "User-Agent": PWC_USER_AGENT},
        timeout=httpx.Timeout(UPSTREAM_READ_TIMEOUT, connect=UPSTREAM_CONNECT_TIMEOUT),
        follow_redirects=False,
        verify=True,
    )


async def fetch_full_pwc_snapshot() -> tuple[list[dict], list[dict], list[dict]]:
    """Fetch areas, all multi-level tasks, and all methods from paperswithcode.co."""
    if _sync_lock.locked():
        raise SyncConflictError("A sync operation is already in progress.")

    async with _sync_lock:
        async with _build_client() as client:
            areas_payload = await _safe_get_json(client, "/areas/with-tasks/")
            areas_raw = areas_payload.get("results")
            if not isinstance(areas_raw, list):
                raise UpstreamError("Invalid areas payload.")

            tasks_raw: list[dict] = []
            for page in range(1, 25):
                t_payload = await _safe_get_json(
                    client, "/tasks/", params={"page": page, "items_per_page": 100}
                )
                results = t_payload.get("results")
                if results is None:
                    results = []
                if not isinstance(results, list):
                    raise UpstreamError("Invalid tasks payload.")
                if not results:
                    break
                tasks_raw.extend(r for r in results if isinstance(r, dict))
                if not t_payload.get("next_page"):
                    break

            if not tasks_raw:
                raise UpstreamError("Upstream returned an empty tasks snapshot.")

            methods_raw: list[dict] = []
            for page in range(1, 25):
                m_payload = await _safe_get_json(
                    client, "/methods/", params={"page": page, "items_per_page": 100}
                )
                results = m_payload.get("results")
                if results is None:
                    results = []
                if not isinstance(results, list):
                    raise UpstreamError("Invalid methods payload.")
                if not results:
                    break
                methods_raw.extend(r for r in results if isinstance(r, dict))
                if not m_payload.get("next_page"):
                    break

            return areas_raw, tasks_raw, methods_raw


def _parse_paper_item(raw: dict[str, Any]) -> PaperSummary:
    """Normalize and sanitize a single upstream paper record."""
    authors_raw = raw.get("authors")
    authors: list[str] = []
    if isinstance(authors_raw, list):
        for a in authors_raw[:6]:
            if isinstance(a, str):
                authors.append(sanitize_text(a, 100))
            elif isinstance(a, dict) and a.get("name"):
                authors.append(sanitize_text(a["name"], 100))

    methods_raw = raw.get("methods")
    methods: list[str] = []
    if isinstance(methods_raw, list):
        for m in methods_raw[:10]:
            if isinstance(m, dict) and m.get("name"):
                methods.append(sanitize_text(m["name"], 100))

    repo_url: str | None = None
    repos = raw.get("repositories")
    if isinstance(repos, list) and repos and isinstance(repos[0], dict):
        repo_url = sanitize_external_url(repos[0].get("url"))

    return PaperSummary(
        id=sanitize_text(raw.get("id") or "", 80),
        title=sanitize_text(raw.get("title") or "Untitled paper", 300),
        abstract=sanitize_text(raw.get("abstract") or "", 1200),
        tldr=sanitize_text(raw.get("tldr") or "", 500),
        published=sanitize_text(raw.get("published") or "", 32) or None,
        conference=sanitize_text(raw.get("conference_name") or raw.get("conference") or "", 120),
        authors=authors,
        citation_count=_safe_nonneg_int(raw.get("citation_count"), 0),
        code_repository_count=_safe_nonneg_int(raw.get("code_repository_count"), 0),
        has_official_implementation=bool(raw.get("has_official_implementation")),
        url_abs=sanitize_external_url(raw.get("url_abs")),
        url_pdf=sanitize_external_url(raw.get("url_pdf")),
        arxiv_id=sanitize_text(raw.get("arxiv_id") or "", 40) or None,
        methods=methods,
        repo_url=repo_url,
    )


async def fetch_task_papers_cached(
    conn,
    task_id: str,
    limit: int = 12,
) -> tuple[list[PaperSummary], bool]:
    """Return cached or freshly fetched top papers for a validated task ID, with stale fallback."""
    if not SLUG_PATTERN.match(task_id):
        raise ValueError("Invalid task ID format.")

    now = time.time()
    stale_papers: list[PaperSummary] | None = None
    row = conn.execute(
        "SELECT fetched_at, payload_json FROM papers_cache WHERE task_id = ?;",
        (task_id,),
    ).fetchone()
    if row:
        try:
            cached_items = json.loads(row["payload_json"])
            if isinstance(cached_items, list):
                parsed_cache = [PaperSummary(**p) for p in cached_items[:limit]]
                if (now - float(row["fetched_at"])) < PAPERS_CACHE_TTL_SECONDS:
                    return parsed_cache, True
                stale_papers = parsed_cache
        except (ValueError, TypeError):
            stale_papers = None

    try:
        async with _build_client() as client:
            payload = await _safe_get_json(
                client,
                "/papers/",
                params={
                    "task": task_id,
                    "items_per_page": min(max(limit, 1), 20),
                    "ordering": "-citation_count",
                },
            )
        results = payload.get("results")
        if results is None:
            results = []
        if not isinstance(results, list):
            raise UpstreamError("Unexpected upstream papers list format.")
    except UpstreamError as exc:
        if stale_papers is not None:
            logger.warning(
                "upstream_stale_cache_fallback",
                extra={
                    "event": "upstream_stale_cache_fallback",
                    "task_id": task_id,
                    "reason": str(exc),
                },
            )
            return stale_papers, True
        raise

    papers = [
        _parse_paper_item(item)
        for item in results[:limit]
        if isinstance(item, dict)
    ]

    try:
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO papers_cache (task_id, fetched_at, payload_json) VALUES (?, ?, ?);",
                (task_id, now, json.dumps([p.model_dump() for p in papers])),
            )
    except sqlite3.Error as exc:
        logger.warning(
            "papers_cache_write_failed",
            extra={"event": "papers_cache_write_failed", "task_id": task_id, "error": str(exc)},
        )
    return papers, False

"""Security-hardened FastAPI backend and single-origin SPA server for PWC Explorer."""

from __future__ import annotations

import csv
import io
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Path as ApiPath, Query, Request, status
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import (
    AREA_REGEX,
    DB_PATH,
    FRONTEND_DIST_DIR,
    SEARCH_MAX_LEN,
    SLUG_REGEX,
    ensure_within_dir,
    get_trusted_hosts,
    is_trust_proxy_enabled,
)
from backend.db import get_conn, init_db_and_seed, upsert_live_snapshot
from backend.graph_engine import (
    build_graph,
    find_shortest_path,
    get_method_detail,
    get_methods_analytics,
    get_overview,
    get_task_detail,
    get_task_method_matrix,
    list_methods,
    list_tasks,
    search_entities,
)
from backend.observability import ObservabilityMiddleware, logger, metrics_registry
from backend.pwc_client import (
    SyncConflictError,
    UpstreamError,
    UpstreamTimeoutError,
    fetch_full_pwc_snapshot,
    fetch_task_papers_cached,
)
from backend.schemas import (
    EndpointMetric,
    GraphResponse,
    MatrixResponse,
    MethodDetail,
    MethodListItem,
    MethodsAnalyticsResponse,
    MetricsResponse,
    OverviewStats,
    PathResult,
    SearchResponse,
    SyncResponse,
    TaskDetail,
    TaskListItem,
    TaskPapersResponse,
)
from backend.security import (
    SecurityHeadersMiddleware,
    rate_limiter,
    sanitize_csv_cell,
    verify_csrf_request,
)

_NODE_ID_REGEX = r"^(ROOT|AREA::[a-zA-Z0-9 &_-]{1,60}|TASK::[a-zA-Z0-9_-]{1,80}|METHOD::[a-zA-Z0-9_-]{1,80})$"


def _client_ip(request: Request) -> str:
    if is_trust_proxy_enabled():
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            first_ip = forwarded.split(",")[0].strip()
            if first_ip:
                return first_ip
    return request.client.host if request.client and request.client.host else "local"


def _limit_api(request: Request) -> None:
    rate_limiter.check("api", _client_ip(request), max_requests=240, window_seconds=60)


def _limit_papers(request: Request) -> None:
    rate_limiter.check("papers", _client_ip(request), max_requests=30, window_seconds=60)


def _limit_sync(request: Request) -> None:
    rate_limiter.check("sync", _client_ip(request), max_requests=3, window_seconds=60)


def create_app(db_path: Path | None = None, dist_dir: Path | None = None) -> FastAPI:
    """Build and configure the FastAPI application instance."""
    resolved_db = db_path or DB_PATH
    resolved_dist = dist_dir or FRONTEND_DIST_DIR

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        init_db_and_seed(app_instance.state.db_path)
        yield

    app = FastAPI(
        title="PWC Explorer API",
        version="3.0.0",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.state.db_path = resolved_db
    app.state.dist_dir = resolved_dist

    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=get_trusted_hosts())
    app.add_middleware(ObservabilityMiddleware)

    @app.exception_handler(Exception)
    async def safe_unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "unhandled_exception",
            extra={
                "event": "unhandled_exception",
                "method": request.method,
                "path": request.url.path,
                "error_type": type(exc).__name__,
            },
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error."},
        )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/metrics", response_model=MetricsResponse, dependencies=[Depends(_limit_api)])
    def metrics(request: Request) -> MetricsResponse:
        with get_conn(request.app.state.db_path) as conn:
            idx_count = conn.execute(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index';"
            ).fetchone()[0]
        return MetricsResponse(
            sqlite_indexes=int(idx_count),
            endpoints=[EndpointMetric(**item) for item in metrics_registry.snapshot()],
        )

    @app.get("/api/overview", response_model=OverviewStats, dependencies=[Depends(_limit_api)])
    def overview(request: Request) -> OverviewStats:
        with get_conn(request.app.state.db_path) as conn:
            return get_overview(conn)

    @app.get("/api/graph", response_model=GraphResponse, dependencies=[Depends(_limit_api)])
    def graph(
        request: Request,
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        min_papers: int = Query(default=0, ge=0, le=50000),
        max_level: int = Query(default=3, ge=1, le=5),
        include_methods: bool = Query(default=True),
        max_methods: int = Query(default=120, ge=0, le=500),
        min_shared_tasks: int = Query(default=1, ge=1, le=50),
        include_sisters: bool = Query(default=False),
        include_method_refs: bool = Query(default=True),
        include_task_refs: bool = Query(default=True),
        include_cooccur: bool = Query(default=False),
        drill_node_id: str | None = Query(default=None, pattern=_NODE_ID_REGEX),
        drill_layer: Literal["auto", "subtasks", "methods"] = Query(default="auto"),
        focus_node_id: str | None = Query(default=None, pattern=_NODE_ID_REGEX),
        focus_hops: int = Query(default=1, ge=1, le=2),
    ) -> GraphResponse:
        with get_conn(request.app.state.db_path) as conn:
            return build_graph(
                conn,
                area=area,
                min_papers=min_papers,
                max_level=max_level,
                include_methods=include_methods,
                max_methods=max_methods,
                min_shared_tasks=min_shared_tasks,
                include_sisters=include_sisters,
                include_method_refs=include_method_refs,
                include_task_refs=include_task_refs,
                include_cooccur=include_cooccur,
                drill_node_id=drill_node_id,
                drill_layer=drill_layer,
                focus_node_id=focus_node_id,
                focus_hops=focus_hops,
            )

    @app.get("/api/graph/path", response_model=PathResult, dependencies=[Depends(_limit_api)])
    def shortest_path(
        request: Request,
        source_id: str = Query(..., pattern=_NODE_ID_REGEX),
        target_id: str = Query(..., pattern=_NODE_ID_REGEX),
        include_hierarchy: bool = Query(default=True),
    ) -> PathResult:
        with get_conn(request.app.state.db_path) as conn:
            return find_shortest_path(
                conn, source_id=source_id, target_id=target_id, include_hierarchy=include_hierarchy
            )

    @app.get("/api/tasks", response_model=list[TaskListItem], dependencies=[Depends(_limit_api)])
    def tasks(
        request: Request,
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        level: int | None = Query(default=None, ge=1, le=5),
        q: str = Query(default="", max_length=SEARCH_MAX_LEN),
        sort_by: Literal["paper_count", "name", "benchmark_count", "level"] = Query(
            default="paper_count"
        ),
        limit: int = Query(default=400, ge=1, le=500),
    ) -> list[TaskListItem]:
        with get_conn(request.app.state.db_path) as conn:
            return list_tasks(
                conn, area=area, level=level, query=q, sort_by=sort_by, limit=limit
            )

    @app.get("/api/tasks/{identifier}", response_model=TaskDetail, dependencies=[Depends(_limit_api)])
    def task_detail(
        request: Request,
        identifier: str = ApiPath(..., pattern=SLUG_REGEX),
    ) -> TaskDetail:
        with get_conn(request.app.state.db_path) as conn:
            detail = get_task_detail(conn, identifier)
        if not detail:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
        return detail

    @app.get(
        "/api/tasks/{identifier}/papers",
        response_model=TaskPapersResponse,
        dependencies=[Depends(_limit_papers)],
    )
    async def task_papers(
        request: Request,
        identifier: str = ApiPath(..., pattern=SLUG_REGEX),
        limit: int = Query(default=10, ge=1, le=20),
    ) -> TaskPapersResponse:
        with get_conn(request.app.state.db_path) as conn:
            detail = get_task_detail(conn, identifier)
            if not detail:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
            try:
                papers, cached = await fetch_task_papers_cached(conn, detail.id, limit=limit)
            except UpstreamTimeoutError as exc:
                logger.error(
                    "task_papers_timeout",
                    extra={"event": "task_papers_timeout", "task_id": detail.id, "detail": str(exc)},
                )
                raise HTTPException(
                    status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                    detail=str(exc),
                ) from exc
            except UpstreamError as exc:
                logger.error(
                    "task_papers_upstream_error",
                    extra={"event": "task_papers_upstream_error", "task_id": detail.id, "detail": str(exc)},
                )
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=str(exc),
                ) from exc
        return TaskPapersResponse(
            task_id=detail.id, task_name=detail.name, cached=cached, papers=papers
        )

    @app.get("/api/methods/analytics", response_model=MethodsAnalyticsResponse, dependencies=[Depends(_limit_api)])
    def methods_analytics(request: Request) -> MethodsAnalyticsResponse:
        with get_conn(request.app.state.db_path) as conn:
            return get_methods_analytics(conn)

    @app.get("/api/methods", response_model=list[MethodListItem], dependencies=[Depends(_limit_api)])
    def methods(
        request: Request,
        q: str = Query(default="", max_length=SEARCH_MAX_LEN),
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        common_only: bool = Query(default=False),
        year_min: int | None = Query(default=None, ge=1900, le=2100),
        year_max: int | None = Query(default=None, ge=1900, le=2100),
        sort_by: Literal["paper_count", "year_desc", "year_asc", "name", "tasks_count"] = Query(
            default="paper_count"
        ),
        limit: int = Query(default=700, ge=1, le=1000),
    ) -> list[MethodListItem]:
        with get_conn(request.app.state.db_path) as conn:
            return list_methods(
                conn,
                query=q,
                area=area,
                common_only=common_only,
                year_min=year_min,
                year_max=year_max,
                sort_by=sort_by,
                limit=limit,
            )

    @app.get("/api/methods/{slug}", response_model=MethodDetail, dependencies=[Depends(_limit_api)])
    def method_detail(
        request: Request,
        slug: str = ApiPath(..., pattern=SLUG_REGEX),
    ) -> MethodDetail:
        with get_conn(request.app.state.db_path) as conn:
            detail = get_method_detail(conn, slug)
        if not detail:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Method not found.")
        return detail

    @app.get("/api/matrix", response_model=MatrixResponse, dependencies=[Depends(_limit_api)])
    def matrix(
        request: Request,
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        max_tasks: int = Query(default=16, ge=4, le=30),
        max_methods: int = Query(default=16, ge=4, le=30),
    ) -> MatrixResponse:
        with get_conn(request.app.state.db_path) as conn:
            return get_task_method_matrix(
                conn, area=area, max_tasks=max_tasks, max_methods=max_methods
            )

    @app.get("/api/search", response_model=SearchResponse, dependencies=[Depends(_limit_api)])
    def search(
        request: Request,
        q: str = Query(..., min_length=1, max_length=SEARCH_MAX_LEN),
        limit: int = Query(default=20, ge=1, le=50),
    ) -> SearchResponse:
        with get_conn(request.app.state.db_path) as conn:
            return search_entities(conn, query=q, limit=limit)

    @app.get("/api/export/tasks.csv", dependencies=[Depends(_limit_api)])
    def export_tasks_csv(
        request: Request,
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        q: str = Query(default="", max_length=SEARCH_MAX_LEN),
    ) -> StreamingResponse:
        with get_conn(request.app.state.db_path) as conn:
            items = list_tasks(conn, area=area, query=q, limit=500)

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "slug",
                "area",
                "level",
                "parent",
                "task",
                "full_path",
                "paper_count",
                "benchmark_count",
                "evaluation_count",
                "top_methods",
            ]
        )
        for item in items:
            writer.writerow(
                [
                    sanitize_csv_cell(item.id),
                    sanitize_csv_cell(item.slug),
                    sanitize_csv_cell(item.area_name),
                    item.level,
                    sanitize_csv_cell(item.parent_name),
                    sanitize_csv_cell(item.name),
                    sanitize_csv_cell(item.full_path),
                    item.paper_count,
                    item.benchmark_count,
                    item.evaluation_count,
                    sanitize_csv_cell(", ".join(m.method_name for m in item.top_methods)),
                ]
            )
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="pwc_tasks_export.csv"',
                "Cache-Control": "no-store",
            },
        )

    @app.get("/api/export/methods.csv", dependencies=[Depends(_limit_api)])
    def export_methods_csv(
        request: Request,
        area: str | None = Query(default=None, pattern=AREA_REGEX),
        q: str = Query(default="", max_length=SEARCH_MAX_LEN),
        common_only: bool = Query(default=False),
    ) -> StreamingResponse:
        with get_conn(request.app.state.db_path) as conn:
            items = list_methods(conn, query=q, area=area, common_only=common_only, limit=1000)

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "slug",
                "name",
                "full_name",
                "area",
                "introduced_year",
                "paper_count",
                "tasks_count",
                "source_paper_title",
            ]
        )
        for item in items:
            writer.writerow(
                [
                    sanitize_csv_cell(item.id),
                    sanitize_csv_cell(item.slug),
                    sanitize_csv_cell(item.name),
                    sanitize_csv_cell(item.full_name),
                    sanitize_csv_cell(item.area_name),
                    item.introduced_year or "",
                    item.paper_count,
                    item.tasks_count,
                    sanitize_csv_cell(item.source_paper_title),
                ]
            )
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": 'attachment; filename="pwc_methods_export.csv"',
                "Cache-Control": "no-store",
            },
        )

    @app.post(
        "/api/sync",
        response_model=SyncResponse,
        dependencies=[Depends(verify_csrf_request), Depends(_limit_sync)],
    )
    async def sync_live(request: Request) -> SyncResponse:
        try:
            areas_raw, tasks_raw, methods_raw = await fetch_full_pwc_snapshot()
        except SyncConflictError as exc:
            logger.warning("sync_conflict", extra={"event": "sync_conflict", "detail": str(exc)})
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc
        except UpstreamTimeoutError as exc:
            logger.error("sync_timeout", extra={"event": "sync_timeout", "detail": str(exc)})
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail=str(exc),
            ) from exc
        except UpstreamError as exc:
            logger.error("sync_upstream_error", extra={"event": "sync_upstream_error", "detail": str(exc)})
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=str(exc),
            ) from exc

        with get_conn(request.app.state.db_path) as conn:
            t_cnt, m_cnt, tm_cnt = upsert_live_snapshot(conn, areas_raw, tasks_raw, methods_raw)

        return SyncResponse(
            status="ok",
            data_source="live_api",
            synced_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            tasks_count=t_cnt,
            methods_count=m_cnt,
            task_method_links=tm_cnt,
            message=f"Synced {t_cnt} multi-level tasks and {m_cnt} methods from paperswithcode.co.",
        )

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(rest: str) -> JSONResponse:
        return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": "Not found."})

    assets_dir = resolved_dist / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if not resolved_dist.is_dir():
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"detail": "Frontend build not found. Run npm run build in frontend/."},
            )
        if full_path:
            candidate = resolved_dist / full_path
            try:
                safe_file = ensure_within_dir(candidate, resolved_dist)
                if safe_file.is_file():
                    return FileResponse(str(safe_file))
            except ValueError:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")

        index_file = ensure_within_dir(resolved_dist / "index.html", resolved_dist)
        if not index_file.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")
        return FileResponse(str(index_file))

    return app


app = create_app()

"""Tests for upstream API failure handling, retries, observability, metrics, and index optimization."""

from __future__ import annotations

import json
import logging
import re
import sqlite3
import time

import httpx
import pytest

from backend import pwc_client
from backend.db import get_conn
from backend.observability import JsonLogFormatter


class _FakeStreamResponse:
    def __init__(self, status_code: int, body: bytes, headers: dict[str, str] | None = None):
        self.status_code = status_code
        self._body = body
        self.headers = headers or {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    async def aiter_bytes(self):
        if self._body:
            yield self._body


class _SequenceClient:
    """Fake async httpx client returning a predefined sequence of responses or exceptions."""

    def __init__(self, outcomes: list):
        self._outcomes = list(outcomes)
        self.calls = 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    def stream(self, _method: str, _url: str, params=None):
        self.calls += 1
        if not self._outcomes:
            raise AssertionError("Unexpected extra upstream call")
        outcome = self._outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def _sample_task(client) -> dict:
    return client.get("/api/tasks", params={"limit": 1}).json()[0]


def test_task_papers_retries_transient_503_then_succeeds(client, monkeypatch):
    monkeypatch.setattr(pwc_client, "RETRY_BASE_DELAY_SECONDS", 0.0)
    task_id = _sample_task(client)["id"]
    payload = json.dumps(
        {
            "results": [
                {
                    "id": "p1",
                    "title": "Sample Paper",
                    "abstract": "Abstract text.",
                    "tldr": "Short summary.",
                    "published": "2024-01-01",
                    "citation_count": "not-a-number",
                    "code_repository_count": None,
                    "methods": [{"name": "SampleMethod"}],
                }
            ]
        }
    ).encode("utf-8")

    fake = _SequenceClient(
        [
            _FakeStreamResponse(503, b"Service Unavailable"),
            _FakeStreamResponse(200, payload),
        ]
    )
    monkeypatch.setattr(pwc_client, "_build_client", lambda: fake)

    resp = client.get(f"/api/tasks/{task_id}/papers")
    assert resp.status_code == 200
    data = resp.json()
    assert fake.calls == 2
    assert data["cached"] is False
    assert len(data["papers"]) == 1
    assert data["papers"][0]["citation_count"] == 0
    assert data["papers"][0]["methods"] == ["SampleMethod"]


def test_task_papers_persistent_timeout_returns_504(client, monkeypatch):
    monkeypatch.setattr(pwc_client, "RETRY_BASE_DELAY_SECONDS", 0.0)
    task_id = _sample_task(client)["id"]
    fake = _SequenceClient(
        [
            httpx.ReadTimeout("timed out"),
            httpx.ReadTimeout("timed out"),
            httpx.ReadTimeout("timed out"),
        ]
    )
    monkeypatch.setattr(pwc_client, "_build_client", lambda: fake)

    resp = client.get(f"/api/tasks/{task_id}/papers")
    assert resp.status_code == 504
    assert fake.calls == 3
    assert "Timeout" in resp.json()["detail"]


def test_task_papers_malformed_json_returns_502(client, monkeypatch):
    monkeypatch.setattr(pwc_client, "RETRY_BASE_DELAY_SECONDS", 0.0)
    task_id = _sample_task(client)["id"]
    fake = _SequenceClient([_FakeStreamResponse(200, b"{not valid json")])
    monkeypatch.setattr(pwc_client, "_build_client", lambda: fake)

    resp = client.get(f"/api/tasks/{task_id}/papers")
    assert resp.status_code == 502
    assert fake.calls == 1
    assert "invalid JSON" in resp.json()["detail"]


def test_task_papers_serves_stale_cache_when_upstream_down(client, monkeypatch):
    monkeypatch.setattr(pwc_client, "RETRY_BASE_DELAY_SECONDS", 0.0)
    task_id = _sample_task(client)["id"]
    db_file = client.app.state.db_path
    stale_ts = time.time() - 99999.0
    stale_payload = json.dumps(
        [
            {
                "id": "cached-1",
                "title": "Cached Landmark Paper",
                "abstract": "Saved earlier.",
                "tldr": "",
                "published": "2023-05-01",
                "conference": "",
                "authors": ["A. Researcher"],
                "citation_count": 42,
                "code_repository_count": 1,
                "has_official_implementation": True,
                "url_abs": "https://arxiv.org/abs/2305.00001",
                "url_pdf": None,
                "arxiv_id": "2305.00001",
                "methods": ["SampleMethod"],
                "repo_url": None,
            }
        ]
    )
    with sqlite3.connect(db_file) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO papers_cache (task_id, fetched_at, payload_json) VALUES (?, ?, ?);",
            (task_id, stale_ts, stale_payload),
        )
        conn.commit()

    fake = _SequenceClient([httpx.ConnectError("offline")] * 3)
    monkeypatch.setattr(pwc_client, "_build_client", lambda: fake)

    resp = client.get(f"/api/tasks/{task_id}/papers")
    assert resp.status_code == 200
    assert fake.calls == 3
    body = resp.json()
    assert body["cached"] is True
    assert body["papers"][0]["title"] == "Cached Landmark Paper"


def test_sync_rejects_empty_tasks_and_preserves_existing_db(client, monkeypatch):
    monkeypatch.setattr(pwc_client, "RETRY_BASE_DELAY_SECONDS", 0.0)
    before_tasks = client.get("/api/overview").json()["total_tasks"]
    assert before_tasks > 0

    fake = _SequenceClient(
        [
            _FakeStreamResponse(200, json.dumps({"results": [{"id": "1", "name": "Vision"}]}).encode()),
            _FakeStreamResponse(200, json.dumps({"results": [], "next_page": None}).encode()),
        ]
    )
    monkeypatch.setattr(pwc_client, "_build_client", lambda: fake)

    resp = client.post(
        "/api/sync",
        headers={"X-Requested-With": "pwc-explorer", "Origin": "http://127.0.0.1:8000"},
    )
    assert resp.status_code == 502
    assert "empty tasks" in resp.json()["detail"].lower()

    # Existing snapshot must remain intact
    overview = client.get("/api/overview").json()
    assert overview["total_tasks"] == before_tasks


def test_sync_conflict_returns_409(client, monkeypatch):
    async def fake_conflict():
        raise pwc_client.SyncConflictError("A sync operation is already in progress.")

    monkeypatch.setattr("backend.main.fetch_full_pwc_snapshot", fake_conflict)
    resp = client.post(
        "/api/sync",
        headers={"X-Requested-With": "pwc-explorer", "Origin": "http://127.0.0.1:8000"},
    )
    assert resp.status_code == 409


def test_observability_headers_metrics_and_structured_logs(client):
    captured: list[str] = []

    class _ListHandler(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            captured.append(self.format(record))

    area_name = client.get("/api/overview").json()["areas"][0]["name"]
    pwc_logger = logging.getLogger("pwc_explorer")
    handler = _ListHandler()
    handler.setFormatter(JsonLogFormatter())
    pwc_logger.addHandler(handler)
    try:
        r1 = client.get(
            "/api/tasks",
            params={"area": area_name},
            headers={"X-Request-ID": "req-abc-123"},
        )
        assert r1.status_code == 200
        assert r1.headers["x-request-id"] == "req-abc-123"
        assert float(r1.headers["x-process-time-ms"]) >= 0.0
        assert float(r1.headers["x-db-time-ms"]) >= 0.0
        assert int(r1.headers["x-db-queries"]) >= 2

        log_records = [json.loads(line) for line in captured]
        req_logs = [entry for entry in log_records if entry.get("event") == "http_request"]
        assert req_logs
        assert req_logs[0]["request_id"] == "req-abc-123"
        assert req_logs[0]["route"] == "/api/tasks"
        assert req_logs[0]["status_code"] == 200
        assert req_logs[0]["db_queries"] >= 2
    finally:
        pwc_logger.removeHandler(handler)

    m_resp = client.get("/api/metrics")
    assert m_resp.status_code == 200
    m_data = m_resp.json()
    assert m_data["sqlite_indexes"] > 0
    routes = {e["route"]: e for e in m_data["endpoints"]}
    assert "GET /api/tasks" in routes
    assert routes["GET /api/tasks"]["requests"] >= 1


def test_unhandled_exception_returns_sanitized_500(client, monkeypatch):
    from fastapi.testclient import TestClient

    def boom(*_args, **_kwargs):
        raise RuntimeError("sensitive internal stack details")

    monkeypatch.setattr("backend.main.get_overview", boom)
    safe_client = TestClient(client.app, raise_server_exceptions=False)
    resp = safe_client.get("/api/overview")
    assert resp.status_code == 500
    assert resp.json() == {"detail": "Internal server error."}
    assert "sensitive" not in resp.text


def test_cloud_deployment_host_and_origin_config(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend.main import create_app
    from backend.security import rate_limiter

    rate_limiter.reset()
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "pwc-explorer.onrender.com")
    monkeypatch.setenv("K_SERVICE", "pwc-explorer")
    monkeypatch.setenv("PWC_TRUST_PROXY", "1")

    async def fake_snapshot():
        return (
            [{"id": "1", "name": "Vision", "description": "Vision tasks"}],
            [
                {
                    "id": "1",
                    "name": "Image Classification",
                    "slug": "image-classification",
                    "area_id": "1",
                    "parent_id": None,
                    "level": 0,
                    "paper_count": 3524,
                    "benchmark_count": 12,
                    "evaluation_count": 40,
                    "keywords": "vision",
                    "description": "Classify images.",
                }
            ],
            [],
        )

    monkeypatch.setattr("backend.main.fetch_full_pwc_snapshot", fake_snapshot)
    db_file = tmp_path / "cloud_test.db"
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    (dist_dir / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")

    app = create_app(db_path=db_file, dist_dir=dist_dir)
    with TestClient(app) as tc:
        ok_host = tc.get("/api/health", headers={"Host": "pwc-explorer.onrender.com"})
        assert ok_host.status_code == 200

        ok_cloudrun = tc.get("/api/health", headers={"Host": "pwc-explorer-abc.a.run.app"})
        assert ok_cloudrun.status_code == 200

        bad_host = tc.get("/api/health", headers={"Host": "evil.attacker.com"})
        assert bad_host.status_code == 400

        ok_sync = tc.post(
            "/api/sync",
            headers={
                "Host": "pwc-explorer.onrender.com",
                "Origin": "https://pwc-explorer.onrender.com",
                "X-Requested-With": "pwc-explorer",
                "X-Forwarded-For": "203.0.113.10, 10.0.0.1",
            },
        )
        assert ok_sync.status_code == 200

        bad_origin = tc.post(
            "/api/sync",
            headers={
                "Host": "pwc-explorer.onrender.com",
                "Origin": "https://evil.example",
                "X-Requested-With": "pwc-explorer",
            },
        )
        assert bad_origin.status_code == 403
    rate_limiter.reset()


def test_local_snapshot_auto_reseeds_on_seed_hash_change(client):
    from backend.db import init_db_and_seed

    sample = _sample_task(client)
    task_id, original_name = sample["id"], sample["name"]

    db_file = client.app.state.db_path
    with sqlite3.connect(db_file) as conn:
        conn.execute("UPDATE tasks SET name = '__stale_name__' WHERE id = ?;", (task_id,))
        conn.execute("UPDATE sync_meta SET value = 'outdated-hash' WHERE key = 'seed_hash';")
        conn.commit()

    init_db_and_seed(db_file)

    task_after = client.get(f"/api/tasks/{task_id}").json()
    assert task_after["name"] == original_name


def test_indexes_eliminate_scans_and_list_methods_sql_sorting(client):
    # Verify common_only + sort_by='tasks_count' applies before LIMIT
    page_limit = 5
    resp = client.get(
        "/api/methods",
        params={"common_only": True, "sort_by": "tasks_count", "limit": page_limit},
    )
    assert resp.status_code == 200
    items = resp.json()
    assert 0 < len(items) <= page_limit
    assert all(m["is_common"] and m["tasks_count"] >= 2 for m in items)
    counts = [m["tasks_count"] for m in items]
    assert counts == sorted(counts, reverse=True)

    # Verify EXPLAIN QUERY PLAN uses our composite/reverse indexes using dynamic samples
    with get_conn(client.app.state.db_path) as conn:
        sample_area = conn.execute("SELECT area_name FROM tasks LIMIT 1;").fetchone()[0]
        sample_tid = conn.execute("SELECT id FROM tasks LIMIT 1;").fetchone()[0]
        sample_mslug = conn.execute("SELECT slug FROM methods LIMIT 1;").fetchone()[0]

        plan_tasks = " | ".join(
            r[3]
            for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT id, name FROM tasks WHERE area_name = ? ORDER BY paper_count DESC LIMIT 50;",
                (sample_area,),
            ).fetchall()
        )
        assert "idx_tasks_area_papers" in plan_tasks
        assert "TEMP B-TREE" not in plan_tasks

        plan_methods = " | ".join(
            r[3]
            for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT slug, name FROM methods WHERE area_name = ? ORDER BY paper_count DESC;",
                (sample_area,),
            ).fetchall()
        )
        assert "idx_methods_area_papers" in plan_methods
        assert not re.search(r"\bSCAN (?:TABLE )?methods\b", plan_methods)

        plan_mlinks = " | ".join(
            r[3]
            for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT source_slug FROM method_links WHERE target_slug = ?;",
                (sample_mslug,),
            ).fetchall()
        )
        assert "idx_method_links_target" in plan_mlinks
        assert not re.search(r"\bSCAN (?:TABLE )?method_links\b", plan_mlinks)

        plan_tlinks = " | ".join(
            r[3]
            for r in conn.execute(
                "EXPLAIN QUERY PLAN SELECT source_task_id FROM task_links WHERE target_task_id = ?;",
                (sample_tid,),
            ).fetchall()
        )
        assert "idx_task_links_target" in plan_tlinks
        assert not re.search(r"\bSCAN (?:TABLE )?task_links\b", plan_tlinks)

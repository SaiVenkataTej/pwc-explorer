"""Security test suite verifying headers, CSP, CSRF, SSRF, SQLi, path traversal, and CSV injection defenses."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from backend.config import BASE_DIR, ensure_within_dir
from backend.security import sanitize_csv_cell, sanitize_external_url


def test_security_headers_and_csp(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert resp.headers["referrer-policy"] == "no-referrer"
    assert resp.headers["cross-origin-opener-policy"] == "same-origin"
    assert resp.headers["cross-origin-resource-policy"] == "same-origin"
    csp = resp.headers["content-security-policy"]
    assert "default-src 'self'" in csp
    assert "script-src 'self'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "object-src 'none'" in csp
    assert "'unsafe-eval'" not in csp


def test_csrf_protection_on_sync(client):
    # Missing X-Requested-With header must be rejected
    r1 = client.post("/api/sync")
    assert r1.status_code == 403

    # Foreign Origin header must be rejected even with custom header
    r2 = client.post(
        "/api/sync",
        headers={"X-Requested-With": "pwc-explorer", "Origin": "https://evil.example"},
    )
    assert r2.status_code == 403


def test_path_traversal_and_invalid_slugs_rejected(client):
    for bad_slug in ["..%2F..%2Fetc%2Fpasswd", "adam;DROP TABLE tasks", "<script>alert(1)</script>"]:
        r_task = client.get(f"/api/tasks/{bad_slug}")
        assert r_task.status_code in (404, 422)
        r_method = client.get(f"/api/methods/{bad_slug}")
        assert r_method.status_code in (404, 422)

    r_spa = client.get("/../../backend/config.py")
    assert r_spa.status_code in (200, 404)
    if r_spa.status_code == 200:
        assert "PWC_API_ORIGIN" not in r_spa.text

    with pytest.raises(ValueError):
        ensure_within_dir(BASE_DIR / ".." / "outside.txt", BASE_DIR)


def test_sqli_payloads_do_not_break_queries_or_mutate_db(client):
    before_tasks = client.get("/api/overview").json()["total_tasks"]
    assert before_tasks > 0

    payload = "' OR 1=1; DROP TABLE tasks; --"
    resp = client.get("/api/search", params={"q": payload})
    assert resp.status_code == 200
    assert resp.json()["results"] == []

    # Verify tasks table remains intact
    overview = client.get("/api/overview")
    assert overview.status_code == 200
    assert overview.json()["total_tasks"] == before_tasks


def test_trusted_host_header_enforcement(client):
    bad = client.get("/api/health", headers={"Host": "evil.attacker.com"})
    assert bad.status_code == 400


def test_url_sanitizer_blocks_ssrf_and_dangerous_schemes():
    assert sanitize_external_url("javascript:alert(1)") is None
    assert sanitize_external_url("data:text/html,<script>1</script>") is None
    assert sanitize_external_url("http://169.254.169.254/latest/meta-data/") is None
    assert sanitize_external_url("https://127.0.0.1:8000/admin") is None
    assert sanitize_external_url("https://localhost/secret") is None
    assert sanitize_external_url("https://user:pass@arxiv.org/abs/1") is None
    assert sanitize_external_url("//evil.com/leak") is None
    assert sanitize_external_url("/../../etc/passwd") is None
    assert sanitize_external_url("/paper/2304.14365") == "https://paperswithcode.co/paper/2304.14365"
    assert sanitize_external_url("https://arxiv.org/abs/1706.03762") == "https://arxiv.org/abs/1706.03762"


def test_csv_formula_injection_neutralized(client, tmp_path: Path):
    assert sanitize_csv_cell("=CMD('calc')") == "'=CMD('calc')"
    assert sanitize_csv_cell("  +1+1") == "'  +1+1"
    assert sanitize_csv_cell("-2+3") == "'-2+3"
    assert sanitize_csv_cell("@SUM(A1:A2)") == "'@SUM(A1:A2)"
    assert sanitize_csv_cell("Transformer") == "Transformer"

    # Inject formula-like value directly into test DB and verify CSV export neutralizes it
    db_file = client.app.state.db_path
    with sqlite3.connect(db_file) as conn:
        conn.execute(
            "INSERT INTO tasks (id, slug, name, area_id, area_name, parent_id, parent_name, level, full_path, is_leaf, subdivisions_count, paper_count, benchmark_count, evaluation_count, keywords, description, image_credit, updated_at) "
            "VALUES ('99999', 'formula-test', '=HYPERLINK(\"http://evil\")', '3', 'General', NULL, 'General', 1, 'General > evil', 1, 0, 1, 0, 0, '', '=1+1', '', '');"
        )
        conn.commit()

    csv_resp = client.get("/api/export/tasks.csv", params={"q": "formula-test"})
    assert csv_resp.status_code == 200
    assert "'=HYPERLINK" in csv_resp.text


def test_rate_limiter_blocks_burst_on_sync(client, monkeypatch):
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
    headers = {"X-Requested-With": "pwc-explorer", "Origin": "http://127.0.0.1:8000"}
    for _ in range(3):
        r = client.post("/api/sync", headers=headers)
        assert r.status_code == 200
    r4 = client.post("/api/sync", headers=headers)
    assert r4.status_code == 429
    assert "retry-after" in r4.headers

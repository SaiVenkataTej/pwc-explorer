"""Pytest fixtures providing isolated temporary SQLite databases and TestClient."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.observability import metrics_registry
from backend.security import rate_limiter


@pytest.fixture()
def client(tmp_path: Path):
    rate_limiter.reset()
    metrics_registry.reset()
    db_file = tmp_path / "test_pwc.db"
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    (dist_dir / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
    app = create_app(db_path=db_file, dist_dir=dist_dir)
    with TestClient(app) as tc:
        yield tc
    rate_limiter.reset()
    metrics_registry.reset()

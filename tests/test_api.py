"""Functional API test suite for PWC Explorer graph, taxonomy, methods, matrix, and sync."""

from __future__ import annotations

import csv

from backend.config import SEED_METHODS_CSV, SEED_TAXONOMY_CSV


def test_overview_and_initial_seed(client):
    with SEED_TAXONOMY_CSV.open("r", encoding="utf-8", newline="") as f:
        seed_task_ids = {
            (r.get("id") or r.get("slug"))
            for r in csv.DictReader(f)
            if (r.get("id") or r.get("slug")) and r.get("task")
        }
    with SEED_METHODS_CSV.open("r", encoding="utf-8", newline="") as f:
        seed_method_ids = {
            r.get("method_id")
            for r in csv.DictReader(f)
            if r.get("method_id") and r.get("method_slug") and r.get("method_name")
        }

    resp = client.get("/api/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["data_source"] == "local_snapshot"
    assert data["total_areas"] == len(data["areas"]) > 0
    assert data["total_tasks"] == len(seed_task_ids) > 0
    assert (data["level1_tasks"] + data["level2_tasks"] + data["level3_tasks"]) == data["total_tasks"]
    assert sum(a["task_count"] for a in data["areas"]) == data["total_tasks"]
    assert data["total_methods"] == len(seed_method_ids) > 0
    assert 0 < data["common_methods_count"] <= data["mapped_methods"] <= data["total_methods"]


def test_area_graph_matches_overview_counts(client):
    overview = client.get("/api/overview").json()
    target_area = max(overview["areas"], key=lambda a: a["task_count"])
    resp = client.get("/api/graph", params={"area": target_area["name"]})
    assert resp.status_code == 200
    data = resp.json()
    assert data["stats"]["task_nodes"] == target_area["task_count"] > 0
    assert data["stats"]["method_nodes"] > 0


def test_progressive_drill_down_levels(client):
    overview = client.get("/api/overview").json()
    # Level 0: Root + all Research Areas
    root_resp = client.get("/api/graph", params={"drill_node_id": "ROOT"})
    assert root_resp.status_code == 200
    root_data = root_resp.json()
    assert root_data["stats"]["total_nodes"] == 1 + overview["total_areas"]
    assert any(n["entity_type"] == "area" and n["subdivisions_count"] > 0 for n in root_data["nodes"])

    # Level 1: Pick an area with subtasks -> L1 tasks only
    area_with_subs = next((a["name"] for a in overview["areas"] if a["subtask_count"] > 0), None)
    assert area_with_subs is not None, "seed has no area with subtasks"
    area_resp = client.get("/api/graph", params={"drill_node_id": f"AREA::{area_with_subs}"})
    assert area_resp.status_code == 200
    area_data = area_resp.json()
    assert area_data["stats"]["task_nodes"] > 0
    assert all(n["level"] <= 1 or n["entity_type"] != "task" for n in area_data["nodes"])

    # Level 2: Drill into a non-leaf task that also has methods
    tasks = client.get("/api/tasks", params={"limit": 500}).json()
    parent_with_methods = next(
        (t for t in tasks if not t["is_leaf"] and t["top_methods"]), None
    )
    assert parent_with_methods is not None, "seed has no non-leaf task with methods"
    task_resp = client.get(
        "/api/graph",
        params={"drill_node_id": f"TASK::{parent_with_methods['id']}", "drill_layer": "auto"},
    )
    assert task_resp.status_code == 200
    task_data = task_resp.json()
    assert any(n["entity_type"] == "task" and n["level"] >= 2 for n in task_data["nodes"])
    assert task_data["stats"]["method_nodes"] == 0

    # Explicit methods toggle on a non-leaf task reveals its methods layer
    task_m_resp = client.get(
        "/api/graph",
        params={"drill_node_id": f"TASK::{parent_with_methods['id']}", "drill_layer": "methods"},
    )
    assert task_m_resp.status_code == 200
    assert task_m_resp.json()["stats"]["method_nodes"] > 0

    # Leaf task automatically reveals its methods
    leaf_with_methods = next((t for t in tasks if t["is_leaf"] and t["top_methods"]), None)
    assert leaf_with_methods is not None, "seed has no leaf task with methods"
    leaf_resp = client.get(
        "/api/graph",
        params={"drill_node_id": f"TASK::{leaf_with_methods['id']}", "drill_layer": "auto"},
    )
    assert leaf_resp.status_code == 200
    assert leaf_resp.json()["stats"]["method_nodes"] > 0

    # Pivot by top common method hub
    top_hubs = client.get(
        "/api/methods", params={"common_only": True, "sort_by": "tasks_count", "limit": 1}
    ).json()
    assert top_hubs, "seed has no common methods"
    top_hub = top_hubs[0]
    m_resp = client.get("/api/graph", params={"drill_node_id": f"METHOD::{top_hub['slug']}"})
    assert m_resp.status_code == 200
    m_data = m_resp.json()
    assert m_data["stats"]["task_nodes"] > 0


def test_shortest_path_between_tasks_sharing_method(client):
    top_hubs = client.get(
        "/api/methods", params={"common_only": True, "sort_by": "tasks_count", "limit": 1}
    ).json()
    assert top_hubs, "seed has no common methods"
    hub_detail = client.get(f"/api/methods/{top_hubs[0]['slug']}").json()
    assert len(hub_detail["tasks"]) >= 2, "common method must link at least two tasks"
    src_tid = hub_detail["tasks"][0]["task_id"]
    tgt_tid = next((t["task_id"] for t in hub_detail["tasks"][1:] if t["task_id"] != src_tid), None)
    assert tgt_tid is not None, "no distinct second task found for shortest-path test"

    resp = client.get(
        "/api/graph/path",
        params={"source_id": f"TASK::{src_tid}", "target_id": f"TASK::{tgt_tid}"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["found"] is True
    assert data["hops"] >= 1
    assert data["node_ids"][0] == f"TASK::{src_tid}"
    assert data["node_ids"][-1] == f"TASK::{tgt_tid}"


def test_task_detail_and_method_detail(client):
    tasks = client.get("/api/tasks", params={"limit": 100}).json()
    picked_task = next((t for t in tasks if t["top_methods"]), None)
    assert picked_task is not None, "seed has no tasks with methods"
    t_resp = client.get(f"/api/tasks/{picked_task['id']}")
    assert t_resp.status_code == 200
    t_data = t_resp.json()
    assert t_data["id"] == picked_task["id"]
    assert t_data["name"] == picked_task["name"]
    assert len(t_data["top_methods"]) > 0

    picked_methods = client.get(
        "/api/methods", params={"common_only": True, "sort_by": "tasks_count", "limit": 1}
    ).json()
    assert picked_methods, "seed has no common methods"
    picked_method = picked_methods[0]
    m_resp = client.get(f"/api/methods/{picked_method['slug']}")
    assert m_resp.status_code == 200
    m_data = m_resp.json()
    assert m_data["slug"] == picked_method["slug"]
    assert m_data["name"] == picked_method["name"]
    assert m_data["is_common"] is True
    assert m_data["tasks_count"] == picked_method["tasks_count"] >= 2


def test_methods_analytics_and_matrix(client):
    analytics = client.get("/api/methods/analytics")
    assert analytics.status_code == 200
    a_data = analytics.json()
    assert len(a_data["timeline"]) > 0
    assert len(a_data["top_hubs"]) > 0
    assert len(a_data["area_breakdown"]) > 0

    grid_size = 10
    matrix = client.get("/api/matrix", params={"max_tasks": grid_size, "max_methods": grid_size})
    assert matrix.status_code == 200
    m_data = matrix.json()
    assert 1 <= len(m_data["tasks"]) <= grid_size
    assert 1 <= len(m_data["methods"]) <= grid_size
    assert len(m_data["similar_pairs"]) > 0


def test_live_sync_populates_multilevel_tasks_and_cross_links(client, monkeypatch):
    async def fake_snapshot():
        return (
            [
                {"id": "1", "name": "Vision", "description": "Computer vision."},
                {"id": "3", "name": "General", "description": "General AI."},
            ],
            [
                {
                    "id": "263",
                    "name": "3D Object Detection",
                    "slug": "3d-object-detection",
                    "area_id": "1",
                    "parent_id": None,
                    "level": 0,
                    "paper_count": 900,
                    "benchmark_count": 8,
                    "evaluation_count": 24,
                    "keywords": "3d detection",
                    "description": "Detect 3D boxes. Related to [3D Occupancy Prediction](/tasks/3d-occupancy-prediction).",
                },
                {
                    "id": "856",
                    "name": "3D Occupancy Prediction",
                    "slug": "3d-occupancy-prediction",
                    "area_id": "1",
                    "parent_id": "263",
                    "level": 1,
                    "paper_count": 191,
                    "benchmark_count": 3,
                    "evaluation_count": 12,
                    "keywords": "occupancy",
                    "description": "Predict 3D occupancy building on [3D Object Detection](/tasks/3d-object-detection).",
                },
            ],
            [
                {
                    "id": "10",
                    "name": "Transformer",
                    "slug": "transformer",
                    "full_name": "Transformer",
                    "area_id": "3",
                    "introduced_year": 2017,
                    "source_title": "Attention Is All You Need",
                    "source_url": "/paper/1706.03762",
                    "keywords": "attention",
                    "aliases": ["Self-Attention Transformer"],
                    "paper_count": 19501,
                    "description": "Uses [Multi-head attention](/methods/multi-head-attention).",
                },
                {
                    "id": "11",
                    "name": "Multi-head attention",
                    "slug": "multi-head-attention",
                    "full_name": "Multi-Head Attention",
                    "area_id": "3",
                    "introduced_year": 2017,
                    "source_title": "Attention Is All You Need",
                    "source_url": "/paper/1706.03762",
                    "keywords": "attention",
                    "aliases": [],
                    "paper_count": 15111,
                    "description": "Parallel attention heads.",
                },
            ],
        )

    monkeypatch.setattr("backend.main.fetch_full_pwc_snapshot", fake_snapshot)
    sync_resp = client.post(
        "/api/sync",
        headers={"X-Requested-With": "pwc-explorer", "Origin": "http://127.0.0.1:8000"},
    )
    assert sync_resp.status_code == 200
    assert sync_resp.json()["tasks_count"] == 2

    overview = client.get("/api/overview").json()
    assert overview["data_source"] == "live_api"
    assert overview["level2_tasks"] == 1
    assert overview["method_links_count"] == 1
    assert overview["task_links_count"] == 2

    child = client.get("/api/tasks/3d-occupancy-prediction").json()
    assert child["level"] == 2
    assert child["full_path"] == "Vision > 3D Object Detection > 3D Occupancy Prediction"
    assert len(child["related_tasks"]) == 1

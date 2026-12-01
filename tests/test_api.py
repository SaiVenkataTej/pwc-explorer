"""Functional API test suite for PWC Explorer graph, taxonomy, methods, matrix, and sync."""

from __future__ import annotations


def test_overview_and_initial_seed(client):
    resp = client.get("/api/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["data_source"] == "local_snapshot"
    assert data["total_areas"] == 6
    assert data["total_tasks"] == 310
    assert data["level1_tasks"] == 189
    assert data["level2_tasks"] == 116
    assert data["level3_tasks"] == 5
    assert data["total_methods"] == 676
    assert data["mapped_methods"] > 200
    assert data["common_methods_count"] > 100
    area_names = {a["name"] for a in data["areas"]}
    assert {"Vision", "General", "Audio", "Language", "Video", "Other"} <= area_names


def test_language_area_graph_non_empty(client):
    resp = client.get("/api/graph", params={"area": "Language"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["stats"]["task_nodes"] == 30
    assert data["stats"]["method_nodes"] > 0


def test_progressive_drill_down_levels(client):
    # Level 0: Root + 6 Research Areas
    root_resp = client.get("/api/graph", params={"drill_node_id": "ROOT"})
    assert root_resp.status_code == 200
    root_data = root_resp.json()
    assert root_data["stats"]["total_nodes"] == 7
    assert any(n["entity_type"] == "area" and n["subdivisions_count"] > 0 for n in root_data["nodes"])

    # Level 1: Vision Area -> L1 tasks only
    vision_resp = client.get("/api/graph", params={"drill_node_id": "AREA::Vision"})
    assert vision_resp.status_code == 200
    vision_data = vision_resp.json()
    assert vision_data["stats"]["task_nodes"] > 40
    assert all(n["level"] <= 1 or n["entity_type"] != "task" for n in vision_data["nodes"])

    # Level 2: Drill into a task with child subtasks -> strict level-by-level (subtasks only, no methods mixed)
    l1_with_kids = next(
        n for n in vision_data["nodes"] if n["entity_type"] == "task" and n["subdivisions_count"] > 0
    )
    task_resp = client.get("/api/graph", params={"drill_node_id": l1_with_kids["id"], "drill_layer": "auto"})
    assert task_resp.status_code == 200
    task_data = task_resp.json()
    assert any(n["entity_type"] == "task" and n["level"] >= 2 for n in task_data["nodes"])
    assert task_data["stats"]["method_nodes"] == 0

    # Explicit methods toggle on a non-leaf task reveals its methods layer
    task_m_resp = client.get("/api/graph", params={"drill_node_id": l1_with_kids["id"], "drill_layer": "methods"})
    assert task_m_resp.status_code == 200
    assert task_m_resp.json()["stats"]["method_nodes"] > 0

    # Leaf task automatically reveals its methods
    leaf_resp = client.get("/api/graph", params={"drill_node_id": "TASK::12", "drill_layer": "auto"})
    assert leaf_resp.status_code == 200
    assert leaf_resp.json()["stats"]["method_nodes"] > 0

    # Pivot by method hub
    m_resp = client.get("/api/graph", params={"drill_node_id": "METHOD::grpo"})
    assert m_resp.status_code == 200
    m_data = m_resp.json()
    assert m_data["stats"]["task_nodes"] >= 10


def test_shortest_path_between_cross_domain_tasks(client):
    resp = client.get(
        "/api/graph/path",
        params={"source_id": "TASK::22", "target_id": "TASK::19"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["found"] is True
    assert 2 <= data["hops"] <= 4
    assert data["node_ids"][0] == "TASK::22"
    assert data["node_ids"][-1] == "TASK::19"


def test_task_detail_and_method_detail(client):
    t_resp = client.get("/api/tasks/22")
    assert t_resp.status_code == 200
    t_data = t_resp.json()
    assert t_data["name"] == "Reinforcement Learning"
    assert len(t_data["top_methods"]) > 0
    assert len(t_data["co_tasks"]) > 0
    assert len(t_data["landmark_papers"]) > 0

    m_resp = client.get("/api/methods/transformer")
    assert m_resp.status_code == 200
    m_data = m_resp.json()
    assert m_data["name"] == "Transformer"
    assert m_data["is_common"] is True
    assert m_data["tasks_count"] >= 50


def test_methods_analytics_and_matrix(client):
    analytics = client.get("/api/methods/analytics")
    assert analytics.status_code == 200
    a_data = analytics.json()
    assert len(a_data["timeline"]) > 15
    assert len(a_data["top_hubs"]) > 10

    matrix = client.get("/api/matrix", params={"max_tasks": 10, "max_methods": 10})
    assert matrix.status_code == 200
    m_data = matrix.json()
    assert len(m_data["tasks"]) == 10
    assert len(m_data["methods"]) == 10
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

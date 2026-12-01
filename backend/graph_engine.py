"""Graph construction, shortest-path search, matrix analytics, and overview aggregations."""

from __future__ import annotations

import json
import re
import sqlite3
from collections import defaultdict, deque

from backend.config import PWC_API_ORIGIN
from backend.schemas import (
    AreaSummary,
    GraphEdge,
    GraphNode,
    GraphResponse,
    LocalPaperRef,
    MatrixMethodRow,
    MatrixResponse,
    MatrixTaskCol,
    MethodDetail,
    MethodListItem,
    MethodRef,
    MethodsAnalyticsResponse,
    MethodTaskRef,
    OverviewStats,
    PathResult,
    SearchResponse,
    SearchResultItem,
    TaskCoOccurRef,
    TaskDatasetRef,
    TaskDetail,
    TaskListItem,
    TaskMethodRef,
    TaskRef,
    TaskSimilarityPair,
    YearBucket,
)
from backend.security import sanitize_external_url


_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_MD_FORMAT_RE = re.compile(r"\*\*|\*|`")
_BOILERPLATE_RE = re.compile(r"\b(This page focuses on|Use this page|Related tasks include)\b.*$", re.IGNORECASE)


def _to_simple_summary(raw: str | None, fallback: str = "", max_chars: int = 240) -> str:
    """Convert raw markdown description into 1-2 clean plain-English sentences without mid-word cuts."""
    text = (raw or "").strip()
    if not text:
        return fallback
    text = _MD_LINK_RE.sub(r"\1", text)
    text = _MD_FORMAT_RE.sub("", text)
    text = " ".join(text.split())
    text = _BOILERPLATE_RE.sub("", text).strip()
    if not text:
        return fallback

    parts = re.split(r"(?<=[.!?])\s+", text)
    complete = [p for p in parts if p and p[-1] in ".!?"]
    if complete:
        chosen = complete[0]
        if len(complete) > 1 and len(chosen) + 1 + len(complete[1]) <= max_chars:
            chosen = f"{chosen} {complete[1]}"
        if len(chosen) <= max_chars:
            return chosen
        clipped = chosen[:max_chars].rsplit(" ", 1)[0]
        return f"{clipped}..."

    if len(text) <= max_chars:
        return text
    clipped = text[:max_chars].rsplit(" ", 1)[0]
    return f"{clipped}..."


def _split_keywords(raw: str) -> list[str]:
    if not raw:
        return []
    return [k.strip() for k in raw.split(",") if k.strip()][:12]


def _get_method_task_counts(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute(
        "SELECT method_slug, COUNT(*) AS cnt FROM task_methods GROUP BY method_slug;"
    ).fetchall()
    return {r["method_slug"]: int(r["cnt"]) for r in rows}


def get_overview(conn: sqlite3.Connection) -> OverviewStats:
    """Compute global summary metrics and area breakdowns."""
    meta = {
        r["key"]: r["value"]
        for r in conn.execute("SELECT key, value FROM sync_meta;").fetchall()
    }
    data_source = "live_api" if meta.get("data_source") == "live_api" else "local_snapshot"

    task_stats = conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN level = 1 THEN 1 ELSE 0 END) AS l1,
            SUM(CASE WHEN level = 2 THEN 1 ELSE 0 END) AS l2,
            SUM(CASE WHEN level >= 3 THEN 1 ELSE 0 END) AS l3,
            COALESCE(SUM(paper_count), 0) AS total_papers,
            COALESCE(SUM(benchmark_count), 0) AS total_benchmarks,
            COALESCE(SUM(evaluation_count), 0) AS total_evaluations
        FROM tasks;
        """
    ).fetchone()

    total_methods = conn.execute("SELECT COUNT(*) FROM methods;").fetchone()[0]
    mapped_methods = conn.execute(
        "SELECT COUNT(DISTINCT method_slug) FROM task_methods;"
    ).fetchone()[0]
    common_methods = conn.execute(
        """
        SELECT COUNT(*) FROM (
            SELECT method_slug FROM task_methods GROUP BY method_slug HAVING COUNT(*) >= 2
        );
        """
    ).fetchone()[0]
    method_links_count = conn.execute("SELECT COUNT(*) FROM method_links;").fetchone()[0]
    task_links_count = conn.execute("SELECT COUNT(*) FROM task_links;").fetchone()[0]

    area_rows = conn.execute(
        """
        SELECT
            a.id,
            a.name,
            a.description,
            COUNT(t.id) AS task_count,
            COALESCE(SUM(t.paper_count), 0) AS total_papers,
            SUM(CASE WHEN t.level >= 2 THEN 1 ELSE 0 END) AS subtask_count
        FROM areas a
        LEFT JOIN tasks t ON t.area_name = a.name
        GROUP BY a.id, a.name, a.description
        ORDER BY total_papers DESC, a.name ASC;
        """
    ).fetchall()

    areas = [
        AreaSummary(
            id=r["id"],
            name=r["name"],
            description=r["description"] or "",
            task_count=int(r["task_count"] or 0),
            total_papers=int(r["total_papers"] or 0),
            subtask_count=int(r["subtask_count"] or 0),
        )
        for r in area_rows
    ]

    return OverviewStats(
        data_source=data_source,
        last_synced_at=meta.get("last_synced_at"),
        total_areas=len(areas),
        total_tasks=int(task_stats["total"] or 0),
        level1_tasks=int(task_stats["l1"] or 0),
        level2_tasks=int(task_stats["l2"] or 0),
        level3_tasks=int(task_stats["l3"] or 0),
        total_methods=int(total_methods),
        mapped_methods=int(mapped_methods),
        common_methods_count=int(common_methods),
        total_papers=int(task_stats["total_papers"] or 0),
        total_benchmarks=int(task_stats["total_benchmarks"] or 0),
        total_evaluations=int(task_stats["total_evaluations"] or 0),
        method_links_count=int(method_links_count),
        task_links_count=int(task_links_count),
        areas=areas,
    )


def build_graph(
    conn: sqlite3.Connection,
    *,
    area: str | None = None,
    min_papers: int = 0,
    max_level: int = 3,
    include_methods: bool = True,
    max_methods: int = 120,
    min_shared_tasks: int = 1,
    include_sisters: bool = False,
    include_method_refs: bool = True,
    include_task_refs: bool = True,
    include_cooccur: bool = False,
    drill_node_id: str | None = None,
    drill_layer: str = "auto",
    focus_node_id: str | None = None,
    focus_hops: int = 1,
) -> GraphResponse:
    """Build filtered Knowledge Graph with hierarchy, methods, cross-links, and progressive drill-down."""
    # Progressive top-down level-by-level drill-down mode
    if drill_node_id:
        return _build_drilled_graph(
            conn,
            drill_node_id=drill_node_id,
            drill_layer=drill_layer,
            min_papers=min_papers,
            include_methods=include_methods,
            max_methods=min(max_methods, 40),
            include_sisters=include_sisters,
            include_method_refs=include_method_refs,
            include_task_refs=include_task_refs,
            include_cooccur=include_cooccur,
        )

    params: list = [min_papers, max_level]
    where = "WHERE paper_count >= ? AND level <= ?"
    if area:
        where += " AND area_name = ?"
        params.append(area)

    task_rows = conn.execute(
        f"""
        SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
               is_leaf, subdivisions_count, paper_count, description
        FROM tasks
        {where}
        ORDER BY level ASC, paper_count DESC;
        """,
        tuple(params),
    ).fetchall()

    # Ensure parent chains remain connected when filtering by min_papers
    selected_tasks = {r["id"]: r for r in task_rows}
    if min_papers > 0 and selected_tasks:
        missing_pids = {
            r["parent_id"]
            for r in task_rows
            if r["parent_id"] and r["parent_id"] not in selected_tasks
        }
        while missing_pids:
            placeholders = ",".join("?" for _ in missing_pids)
            extra = conn.execute(
                f"""
                SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
                       is_leaf, subdivisions_count, paper_count, description
                FROM tasks WHERE id IN ({placeholders});
                """,
                tuple(missing_pids),
            ).fetchall()
            if not extra:
                break
            next_missing: set[str] = set()
            for r in extra:
                selected_tasks[r["id"]] = r
                if r["parent_id"] and r["parent_id"] not in selected_tasks:
                    next_missing.add(r["parent_id"])
            missing_pids = next_missing

    nodes: dict[str, GraphNode] = {}
    edges: dict[str, GraphEdge] = {}

    def add_edge(src: str, tgt: str, etype: str, weight: int = 1) -> None:
        if src == tgt or src not in nodes or tgt not in nodes:
            return
        eid = f"{etype}::{src}->{tgt}"
        if eid not in edges:
            edges[eid] = GraphEdge(
                id=eid, source=src, target=tgt, edge_type=etype, weight=weight
            )

    root_id = "ROOT"
    root_label = area if area else "All AI Research"
    total_area_papers = sum(int(r["paper_count"]) for r in selected_tasks.values())
    nodes[root_id] = GraphNode(
        id=root_id,
        entity_type="root",
        entity_id="root",
        label=root_label,
        area=area or "",
        level=0,
        is_leaf=False,
        paper_count=total_area_papers,
        summary=f"{len(selected_tasks)} tasks across {'1 area' if area else '6 AI areas'}",
    )

    if not area:
        area_stats: dict[str, tuple[int, int]] = defaultdict(lambda: (0, 0))
        for r in selected_tasks.values():
            cnt, psum = area_stats[r["area_name"]]
            area_stats[r["area_name"]] = (cnt + 1, psum + int(r["paper_count"]))
        area_desc_map = {
            a["name"]: a["description"]
            for a in conn.execute("SELECT name, description FROM areas;").fetchall()
        }
        for aname, (tcnt, psum) in sorted(area_stats.items()):
            aid = f"AREA::{aname}"
            nodes[aid] = GraphNode(
                id=aid,
                entity_type="area",
                entity_id=aname,
                label=aname,
                area=aname,
                level=0,
                is_leaf=False,
                subdivisions_count=tcnt,
                paper_count=psum,
                summary=_to_simple_summary(area_desc_map.get(aname), f"{tcnt} AI research tasks."),
            )
            add_edge(root_id, aid, "hierarchy", weight=3)

    for r in selected_tasks.values():
        nid = f"TASK::{r['id']}"
        nodes[nid] = GraphNode(
            id=nid,
            entity_type="task",
            entity_id=r["id"],
            label=r["name"],
            area=r["area_name"],
            level=int(r["level"]),
            is_leaf=bool(r["is_leaf"]),
            subdivisions_count=int(r["subdivisions_count"]),
            paper_count=int(r["paper_count"]),
            slug=r["slug"],
            full_path=r["full_path"],
            summary=_to_simple_summary(r["description"], f"AI task in {r['area_name']}."),
        )

    for r in selected_tasks.values():
        nid = f"TASK::{r['id']}"
        if r["parent_id"] and f"TASK::{r['parent_id']}" in nodes:
            add_edge(f"TASK::{r['parent_id']}", nid, "hierarchy", weight=2)
        elif area:
            add_edge(root_id, nid, "hierarchy", weight=2)
        else:
            add_edge(f"AREA::{r['area_name']}", nid, "hierarchy", weight=2)

    method_task_counts = _get_method_task_counts(conn)
    selected_method_slugs: set[str] = set()

    if include_methods and selected_tasks:
        placeholders = ",".join("?" for _ in selected_tasks)
        tm_rows = conn.execute(
            f"""
            SELECT tm.task_id, tm.method_slug, tm.method_name, tm.paper_mentions,
                   m.paper_count, m.introduced_year, m.area_name, m.description
            FROM task_methods tm
            LEFT JOIN methods m ON m.slug = tm.method_slug
            WHERE tm.task_id IN ({placeholders})
            ORDER BY tm.paper_mentions DESC;
            """,
            tuple(selected_tasks.keys()),
        ).fetchall()

        # Rank methods by (shared tasks in view, total mentions)
        method_scores: dict[str, int] = defaultdict(int)
        method_view_tasks: dict[str, set[str]] = defaultdict(set)
        for tm in tm_rows:
            mslug = tm["method_slug"]
            method_scores[mslug] += int(tm["paper_mentions"])
            method_view_tasks[mslug].add(tm["task_id"])

        eligible_slugs = [
            slug
            for slug, _ in sorted(
                method_scores.items(),
                key=lambda kv: (len(method_view_tasks[kv[0]]), kv[1]),
                reverse=True,
            )
            if method_task_counts.get(slug, 1) >= min_shared_tasks
        ][:max_methods]
        selected_method_slugs = set(eligible_slugs)

        method_meta: dict[str, sqlite3.Row] = {}
        for tm in tm_rows:
            if tm["method_slug"] in selected_method_slugs and tm["method_slug"] not in method_meta:
                method_meta[tm["method_slug"]] = tm

        for mslug, tm in method_meta.items():
            mid = f"METHOD::{mslug}"
            shared_cnt = method_task_counts.get(mslug, 1)
            nodes[mid] = GraphNode(
                id=mid,
                entity_type="method",
                entity_id=mslug,
                label=tm["method_name"],
                area=tm["area_name"] or "General",
                level=4,
                is_leaf=True,
                is_common_method=shared_cnt >= 2,
                paper_count=int(tm["paper_count"] or tm["paper_mentions"]),
                shared_tasks_count=shared_cnt,
                introduced_year=tm["introduced_year"],
                slug=mslug,
                summary=_to_simple_summary(tm["description"], f"Method used in {shared_cnt} AI tasks."),
            )

        for tm in tm_rows:
            if tm["method_slug"] in selected_method_slugs:
                add_edge(
                    f"TASK::{tm['task_id']}",
                    f"METHOD::{tm['method_slug']}",
                    "task_method",
                    weight=int(tm["paper_mentions"]),
                )

    if include_sisters and selected_tasks:
        by_parent: dict[tuple[str, str], list[str]] = defaultdict(list)
        for r in selected_tasks.values():
            pkey = r["parent_id"] or r["area_name"]
            by_parent[(r["area_name"], pkey)].append(r["id"])
        seen_sister_pairs: set[tuple[str, str]] = set()
        for group_ids in by_parent.values():
            if len(group_ids) < 2:
                continue
            limited = group_ids[:12]
            for idx, a_id in enumerate(limited):
                for b_id in limited[idx + 1 : idx + 4]:
                    pair = (min(a_id, b_id), max(a_id, b_id))
                    if pair not in seen_sister_pairs:
                        seen_sister_pairs.add(pair)
                        add_edge(f"TASK::{pair[0]}", f"TASK::{pair[1]}", "sister", weight=1)

    if include_method_refs and selected_method_slugs:
        m_links = conn.execute("SELECT source_slug, target_slug FROM method_links;").fetchall()
        for ml in m_links:
            if ml["source_slug"] in selected_method_slugs and ml["target_slug"] in selected_method_slugs:
                add_edge(
                    f"METHOD::{ml['source_slug']}",
                    f"METHOD::{ml['target_slug']}",
                    "method_ref",
                    weight=1,
                )

    if include_task_refs and selected_tasks:
        t_links = conn.execute("SELECT source_task_id, target_task_id FROM task_links;").fetchall()
        for tl in t_links:
            if tl["source_task_id"] in selected_tasks and tl["target_task_id"] in selected_tasks:
                add_edge(
                    f"TASK::{tl['source_task_id']}",
                    f"TASK::{tl['target_task_id']}",
                    "task_ref",
                    weight=1,
                )

    if include_cooccur and selected_tasks:
        co_links = conn.execute(
            "SELECT task_id, co_task_id, cooccur_count FROM task_cooccurs WHERE cooccur_count >= 3 ORDER BY cooccur_count DESC;"
        ).fetchall()
        seen_co: set[tuple[str, str]] = set()
        for cl in co_links:
            a, b = cl["task_id"], cl["co_task_id"]
            if a in selected_tasks and b in selected_tasks:
                pair = (min(a, b), max(a, b))
                if pair not in seen_co:
                    seen_co.add(pair)
                    add_edge(
                        f"TASK::{pair[0]}",
                        f"TASK::{pair[1]}",
                        "cooccur",
                        weight=int(cl["cooccur_count"]),
                    )

    # Optional neighborhood isolation filter
    if focus_node_id and focus_node_id in nodes:
        adj: dict[str, set[str]] = defaultdict(set)
        for e in edges.values():
            adj[e.source].add(e.target)
            adj[e.target].add(e.source)
        keep: set[str] = {focus_node_id}
        frontier: set[str] = {focus_node_id}
        for _ in range(max(1, min(focus_hops, 2))):
            next_frontier: set[str] = set()
            for nid in frontier:
                next_frontier.update(adj[nid])
            new_nodes = next_frontier - keep
            keep.update(new_nodes)
            frontier = new_nodes
        nodes = {nid: n for nid, n in nodes.items() if nid in keep}
        edges = {
            eid: e
            for eid, e in edges.items()
            if e.source in keep and e.target in keep
        }

    node_list = list(nodes.values())
    edge_list = list(edges.values())
    return GraphResponse(
        nodes=node_list,
        edges=edge_list,
        stats={
            "total_nodes": len(node_list),
            "total_edges": len(edge_list),
            "task_nodes": sum(1 for n in node_list if n.entity_type == "task"),
            "method_nodes": sum(1 for n in node_list if n.entity_type == "method"),
        },
    )


def _task_row_to_node(r: sqlite3.Row) -> GraphNode:
    return GraphNode(
        id=f"TASK::{r['id']}",
        entity_type="task",
        entity_id=r["id"],
        label=r["name"],
        area=r["area_name"],
        level=int(r["level"]),
        is_leaf=bool(r["is_leaf"]),
        subdivisions_count=int(r["subdivisions_count"]),
        paper_count=int(r["paper_count"]),
        slug=r["slug"],
        full_path=r["full_path"],
        summary=_to_simple_summary(r["description"], f"AI task in {r['area_name']}."),
    )


def _build_drilled_graph(
    conn: sqlite3.Connection,
    *,
    drill_node_id: str,
    drill_layer: str = "auto",
    min_papers: int = 0,
    include_methods: bool = True,
    max_methods: int = 30,
    include_sisters: bool = False,
    include_method_refs: bool = True,
    include_task_refs: bool = True,
    include_cooccur: bool = False,
) -> GraphResponse:
    """Build a focused top-down drill-down subgraph centered on ROOT, an Area, a Task, or a Method."""
    nodes: dict[str, GraphNode] = {}
    edges: dict[str, GraphEdge] = {}
    method_task_counts = _get_method_task_counts(conn)

    def add_edge(src: str, tgt: str, etype: str, weight: int = 1) -> None:
        if src == tgt or src not in nodes or tgt not in nodes:
            return
        eid = f"{etype}::{src}->{tgt}"
        if eid not in edges:
            edges[eid] = GraphEdge(id=eid, source=src, target=tgt, edge_type=etype, weight=weight)

    def add_method_node(mslug: str, mname: str, marea: str, m_papers: int, year: int | None, desc: str) -> str:
        mid = f"METHOD::{mslug}"
        if mid not in nodes:
            shared_cnt = method_task_counts.get(mslug, 1)
            nodes[mid] = GraphNode(
                id=mid,
                entity_type="method",
                entity_id=mslug,
                label=mname,
                area=marea or "General",
                level=4,
                is_leaf=True,
                is_common_method=shared_cnt >= 2,
                paper_count=m_papers,
                shared_tasks_count=shared_cnt,
                introduced_year=year,
                slug=mslug,
                summary=_to_simple_summary(desc, f"AI/ML method used across {shared_cnt} tasks."),
            )
        return mid

    area_rows = conn.execute(
        """
        SELECT a.name, a.description, COUNT(t.id) AS task_count, COALESCE(SUM(t.paper_count), 0) AS total_papers
        FROM areas a LEFT JOIN tasks t ON t.area_name = a.name
        GROUP BY a.name, a.description ORDER BY total_papers DESC;
        """
    ).fetchall()
    area_info = {r["name"]: r for r in area_rows}
    total_all_papers = sum(int(r["total_papers"] or 0) for r in area_rows)
    total_all_tasks = sum(int(r["task_count"] or 0) for r in area_rows)

    if drill_node_id == "ROOT":
        nodes["ROOT"] = GraphNode(
            id="ROOT",
            entity_type="root",
            entity_id="root",
            label="All AI Research",
            level=0,
            is_leaf=False,
            subdivisions_count=len(area_rows),
            paper_count=total_all_papers,
            summary=f"{total_all_tasks} tasks across {len(area_rows)} research areas — click any area to drill down.",
        )
        for ar in area_rows:
            aid = f"AREA::{ar['name']}"
            nodes[aid] = GraphNode(
                id=aid,
                entity_type="area",
                entity_id=ar["name"],
                label=ar["name"],
                area=ar["name"],
                level=0,
                is_leaf=False,
                subdivisions_count=int(ar["task_count"] or 0),
                paper_count=int(ar["total_papers"] or 0),
                summary=_to_simple_summary(ar["description"], f"{ar['task_count']} tasks in {ar['name']}."),
            )
            add_edge("ROOT", aid, "hierarchy", weight=3)

    elif drill_node_id.startswith("AREA::"):
        aname = drill_node_id[len("AREA::") :]
        ar = area_info.get(aname)
        if ar:
            aid = f"AREA::{aname}"
            nodes[aid] = GraphNode(
                id=aid,
                entity_type="area",
                entity_id=aname,
                label=aname,
                area=aname,
                level=0,
                is_leaf=False,
                subdivisions_count=int(ar["task_count"] or 0),
                paper_count=int(ar["total_papers"] or 0),
                summary=_to_simple_summary(ar["description"], f"{ar['task_count']} tasks in {aname}."),
            )
            l1_tasks = conn.execute(
                """
                SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
                       is_leaf, subdivisions_count, paper_count, description
                FROM tasks
                WHERE area_name = ? AND level = 1 AND paper_count >= ?
                ORDER BY paper_count DESC;
                """,
                (aname, min_papers),
            ).fetchall()
            for t in l1_tasks:
                tnode = _task_row_to_node(t)
                nodes[tnode.id] = tnode
                add_edge(aid, tnode.id, "hierarchy", weight=2)

    elif drill_node_id.startswith("TASK::"):
        tid_raw = drill_node_id[len("TASK::") :]
        center = conn.execute(
            """
            SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
                   is_leaf, subdivisions_count, paper_count, description
            FROM tasks WHERE id = ? OR slug = ? LIMIT 1;
            """,
            (tid_raw, tid_raw),
        ).fetchone()
        if center:
            cid = center["id"]
            aname = center["area_name"]
            cnode = _task_row_to_node(center)
            nodes[cnode.id] = cnode

            # Direct children at the next level
            child_rows = conn.execute(
                """
                SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
                       is_leaf, subdivisions_count, paper_count, description
                FROM tasks WHERE parent_id = ? AND paper_count >= ?
                ORDER BY paper_count DESC;
                """,
                (cid, min_papers),
            ).fetchall()

            show_subtasks_level = bool(child_rows) and drill_layer != "methods"
            if show_subtasks_level:
                for ch in child_rows:
                    chnode = _task_row_to_node(ch)
                    nodes[chnode.id] = chnode
                    add_edge(f"TASK::{cid}", chnode.id, "hierarchy", weight=2)
            else:
                if include_sisters and center["parent_id"]:
                    sisters = conn.execute(
                        """
                        SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
                               is_leaf, subdivisions_count, paper_count, description
                        FROM tasks WHERE parent_id = ? AND id != ?
                        ORDER BY paper_count DESC LIMIT 8;
                        """,
                        (center["parent_id"], cid),
                    ).fetchall()
                    for s in sisters:
                        snode = _task_row_to_node(s)
                        nodes[snode.id] = snode
                        add_edge(f"TASK::{cid}", snode.id, "sister", weight=1)

                if include_task_refs:
                    rel_rows = conn.execute(
                        """
                        SELECT DISTINCT t.id, t.slug, t.name, t.area_name, t.parent_id, t.parent_name,
                               t.level, t.full_path, t.is_leaf, t.subdivisions_count, t.paper_count, t.description
                        FROM task_links tl
                        JOIN tasks t ON (t.id = tl.target_task_id OR t.id = tl.source_task_id)
                        WHERE (tl.source_task_id = ? OR tl.target_task_id = ?) AND t.id != ?
                        ORDER BY t.paper_count DESC LIMIT 8;
                        """,
                        (cid, cid, cid),
                    ).fetchall()
                    for r in rel_rows:
                        rnode = _task_row_to_node(r)
                        nodes[rnode.id] = rnode
                        add_edge(f"TASK::{cid}", rnode.id, "task_ref", weight=1)

                if include_cooccur:
                    co_rows = conn.execute(
                        """
                        SELECT t.id, t.slug, t.name, t.area_name, t.parent_id, t.parent_name,
                               t.level, t.full_path, t.is_leaf, t.subdivisions_count, t.paper_count, t.description,
                               tc.cooccur_count
                        FROM task_cooccurs tc
                        JOIN tasks t ON t.id = tc.co_task_id
                        WHERE tc.task_id = ? ORDER BY tc.cooccur_count DESC LIMIT 8;
                        """,
                        (cid,),
                    ).fetchall()
                    for c in co_rows:
                        cnode = _task_row_to_node(c)
                        nodes[cnode.id] = cnode
                        add_edge(f"TASK::{cid}", cnode.id, "cooccur", weight=int(c["cooccur_count"]))

                if include_methods:
                    tm_rows = conn.execute(
                        """
                        SELECT tm.task_id, tm.method_slug, tm.method_name, tm.paper_mentions,
                               m.paper_count, m.introduced_year, m.area_name, m.description
                        FROM task_methods tm
                        LEFT JOIN methods m ON m.slug = tm.method_slug
                        WHERE tm.task_id = ?
                        ORDER BY tm.paper_mentions DESC
                        LIMIT ?;
                        """,
                        (cid, min(max_methods, 18)),
                    ).fetchall()
                    seen_mslugs: list[str] = []
                    for tm in tm_rows:
                        mslug = tm["method_slug"]
                        seen_mslugs.append(mslug)
                        mid = add_method_node(
                            mslug,
                            tm["method_name"],
                            tm["area_name"] or aname,
                            int(tm["paper_count"] or tm["paper_mentions"]),
                            tm["introduced_year"],
                            tm["description"] or "",
                        )
                        add_edge(f"TASK::{cid}", mid, "task_method", weight=int(tm["paper_mentions"]))

                    if include_method_refs and seen_mslugs:
                        m_links = conn.execute("SELECT source_slug, target_slug FROM method_links;").fetchall()
                        mset = set(seen_mslugs)
                        for ml in m_links:
                            if ml["source_slug"] in mset and ml["target_slug"] in mset:
                                add_edge(f"METHOD::{ml['source_slug']}", f"METHOD::{ml['target_slug']}", "method_ref", weight=1)

    elif drill_node_id.startswith("METHOD::"):
        mslug = drill_node_id[len("METHOD::") :]
        m_row = conn.execute(
            """
            SELECT slug, name, area_name, introduced_year, paper_count, description
            FROM methods WHERE slug = ? LIMIT 1;
            """,
            (mslug,),
        ).fetchone()
        if m_row:
            mid = add_method_node(
                m_row["slug"],
                m_row["name"],
                m_row["area_name"] or "General",
                int(m_row["paper_count"]),
                m_row["introduced_year"],
                m_row["description"] or "",
            )
            t_rows = conn.execute(
                """
                SELECT t.id, t.slug, t.name, t.area_name, t.parent_id, t.parent_name,
                       t.level, t.full_path, t.is_leaf, t.subdivisions_count, t.paper_count, t.description,
                       tm.paper_mentions
                FROM task_methods tm
                JOIN tasks t ON t.id = tm.task_id
                WHERE tm.method_slug = ?
                ORDER BY tm.paper_mentions DESC, t.paper_count DESC LIMIT 25;
                """,
                (mslug,),
            ).fetchall()
            for tr in t_rows:
                tnode = _task_row_to_node(tr)
                nodes[tnode.id] = tnode
                add_edge(mid, tnode.id, "task_method", weight=int(tr["paper_mentions"]))

            if include_method_refs:
                rel_m = conn.execute(
                    """
                    SELECT DISTINCT m.slug, m.name, m.area_name, m.introduced_year, m.paper_count, m.description
                    FROM method_links ml
                    JOIN methods m ON (m.slug = ml.target_slug OR m.slug = ml.source_slug)
                    WHERE (ml.source_slug = ? OR ml.target_slug = ?) AND m.slug != ?
                    ORDER BY m.paper_count DESC LIMIT 12;
                    """,
                    (mslug, mslug, mslug),
                ).fetchall()
                for rm in rel_m:
                    rmid = add_method_node(
                        rm["slug"],
                        rm["name"],
                        rm["area_name"] or "General",
                        int(rm["paper_count"]),
                        rm["introduced_year"],
                        rm["description"] or "",
                    )
                    add_edge(mid, rmid, "method_ref", weight=1)

    node_list = list(nodes.values())
    edge_list = list(edges.values())
    return GraphResponse(
        nodes=node_list,
        edges=edge_list,
        stats={
            "total_nodes": len(node_list),
            "total_edges": len(edge_list),
            "task_nodes": sum(1 for n in node_list if n.entity_type == "task"),
            "method_nodes": sum(1 for n in node_list if n.entity_type == "method"),
        },
    )


def find_shortest_path(
    conn: sqlite3.Connection, source_id: str, target_id: str, include_hierarchy: bool = True
) -> PathResult:
    """Find shortest path across tasks, methods, and cross-links using BFS."""
    graph = build_graph(
        conn,
        include_methods=True,
        max_methods=676,
        min_shared_tasks=1,
        include_sisters=False,
        include_method_refs=True,
        include_task_refs=True,
    )
    node_map = {n.id: n for n in graph.nodes}
    if source_id not in node_map or target_id not in node_map:
        return PathResult(found=False, source_id=source_id, target_id=target_id, hops=0, node_ids=[], nodes=[])

    if source_id == target_id:
        return PathResult(
            found=True,
            source_id=source_id,
            target_id=target_id,
            hops=0,
            node_ids=[source_id],
            nodes=[node_map[source_id]],
        )

    adj: dict[str, list[str]] = defaultdict(list)
    for e in graph.edges:
        if not include_hierarchy and e.edge_type == "hierarchy":
            continue
        # Avoid trivially routing every task through ROOT unless one endpoint is ROOT/AREA
        if (
            e.source == "ROOT" or e.target == "ROOT"
        ) and source_id != "ROOT" and target_id != "ROOT":
            continue
        adj[e.source].append(e.target)
        adj[e.target].append(e.source)

    queue: deque[str] = deque([source_id])
    parent: dict[str, str | None] = {source_id: None}
    while queue:
        cur = queue.popleft()
        if cur == target_id:
            break
        for nxt in adj[cur]:
            if nxt not in parent:
                parent[nxt] = cur
                queue.append(nxt)

    if target_id not in parent:
        return PathResult(found=False, source_id=source_id, target_id=target_id, hops=0, node_ids=[], nodes=[])

    path: list[str] = []
    cur: str | None = target_id
    while cur is not None:
        path.append(cur)
        cur = parent[cur]
    path.reverse()
    return PathResult(
        found=True,
        source_id=source_id,
        target_id=target_id,
        hops=len(path) - 1,
        node_ids=path,
        nodes=[node_map[nid] for nid in path],
    )


def list_tasks(
    conn: sqlite3.Connection,
    *,
    area: str | None = None,
    level: int | None = None,
    query: str = "",
    sort_by: str = "paper_count",
    limit: int = 400,
) -> list[TaskListItem]:
    """Return filtered, sorted tasks hydrated with top methods."""
    clauses: list[str] = []
    params: list = []
    if area:
        clauses.append("area_name = ?")
        params.append(area)
    if level is not None:
        clauses.append("level = ?")
        params.append(level)
    if query:
        q_like = f"%{query.strip().lower()}%"
        clauses.append("(LOWER(name) LIKE ? OR LOWER(slug) LIKE ? OR LOWER(keywords) LIKE ? OR LOWER(description) LIKE ?)")
        params.extend([q_like, q_like, q_like, q_like])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "paper_count": "paper_count DESC, name ASC",
        "name": "name ASC",
        "benchmark_count": "benchmark_count DESC, paper_count DESC",
        "level": "level ASC, paper_count DESC",
    }
    order_sql = order_map.get(sort_by, "paper_count DESC, name ASC")
    params.append(limit)

    rows = conn.execute(
        f"""
        SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
               is_leaf, subdivisions_count, paper_count, benchmark_count, evaluation_count,
               keywords, description
        FROM tasks
        {where}
        ORDER BY {order_sql}
        LIMIT ?;
        """,
        tuple(params),
    ).fetchall()

    method_counts = _get_method_task_counts(conn)
    tm_by_task: dict[str, list[TaskMethodRef]] = defaultdict(list)
    if rows:
        task_ids = [r["id"] for r in rows]
        placeholders = ",".join("?" for _ in task_ids)
        tm_rows = conn.execute(
            f"""
            SELECT task_id, method_slug, method_name, paper_mentions, introduced_year
            FROM task_methods
            WHERE task_id IN ({placeholders})
            ORDER BY paper_mentions DESC;
            """,
            tuple(task_ids),
        ).fetchall()
        for tm in tm_rows:
            shared = method_counts.get(tm["method_slug"], 1)
            tm_by_task[tm["task_id"]].append(
                TaskMethodRef(
                    method_slug=tm["method_slug"],
                    method_name=tm["method_name"],
                    paper_mentions=int(tm["paper_mentions"]),
                    introduced_year=tm["introduced_year"],
                    shared_tasks_count=shared,
                    is_common=shared >= 2,
                )
            )

    return [
        TaskListItem(
            id=r["id"],
            slug=r["slug"],
            name=r["name"],
            area_name=r["area_name"],
            parent_id=r["parent_id"],
            parent_name=r["parent_name"],
            level=int(r["level"]),
            full_path=r["full_path"],
            is_leaf=bool(r["is_leaf"]),
            subdivisions_count=int(r["subdivisions_count"]),
            paper_count=int(r["paper_count"]),
            benchmark_count=int(r["benchmark_count"]),
            evaluation_count=int(r["evaluation_count"]),
            keywords=_split_keywords(r["keywords"] or ""),
            description=r["description"] or "",
            top_methods=tm_by_task.get(r["id"], [])[:8],
        )
        for r in rows
    ]


def get_task_detail(conn: sqlite3.Connection, identifier: str) -> TaskDetail | None:
    """Retrieve complete task record by ID or slug, including children, sisters, and links."""
    row = conn.execute(
        """
        SELECT id, slug, name, area_name, parent_id, parent_name, level, full_path,
               is_leaf, subdivisions_count, paper_count, benchmark_count, evaluation_count,
               keywords, description, image_credit
        FROM tasks WHERE id = ? OR slug = ? LIMIT 1;
        """,
        (identifier, identifier),
    ).fetchone()
    if not row:
        return None

    tid = row["id"]
    method_counts = _get_method_task_counts(conn)
    tm_rows = conn.execute(
        """
        SELECT method_slug, method_name, paper_mentions, introduced_year
        FROM task_methods WHERE task_id = ? ORDER BY paper_mentions DESC;
        """,
        (tid,),
    ).fetchall()
    top_methods = [
        TaskMethodRef(
            method_slug=tm["method_slug"],
            method_name=tm["method_name"],
            paper_mentions=int(tm["paper_mentions"]),
            introduced_year=tm["introduced_year"],
            shared_tasks_count=method_counts.get(tm["method_slug"], 1),
            is_common=method_counts.get(tm["method_slug"], 1) >= 2,
        )
        for tm in tm_rows
    ]

    def to_ref(r: sqlite3.Row) -> TaskRef:
        return TaskRef(
            id=r["id"],
            slug=r["slug"],
            name=r["name"],
            area_name=r["area_name"],
            level=int(r["level"]),
            paper_count=int(r["paper_count"]),
        )

    child_rows = conn.execute(
        "SELECT id, slug, name, area_name, level, paper_count FROM tasks WHERE parent_id = ? ORDER BY paper_count DESC;",
        (tid,),
    ).fetchall()

    if row["parent_id"]:
        sister_rows = conn.execute(
            """
            SELECT id, slug, name, area_name, level, paper_count
            FROM tasks WHERE parent_id = ? AND id != ?
            ORDER BY paper_count DESC LIMIT 12;
            """,
            (row["parent_id"], tid),
        ).fetchall()
    else:
        sister_rows = conn.execute(
            """
            SELECT id, slug, name, area_name, level, paper_count
            FROM tasks WHERE area_name = ? AND parent_id IS NULL AND id != ?
            ORDER BY paper_count DESC LIMIT 12;
            """,
            (row["area_name"], tid),
        ).fetchall()

    related_rows = conn.execute(
        """
        SELECT DISTINCT t.id, t.slug, t.name, t.area_name, t.level, t.paper_count
        FROM task_links tl
        JOIN tasks t ON (t.id = tl.target_task_id OR t.id = tl.source_task_id)
        WHERE (tl.source_task_id = ? OR tl.target_task_id = ?) AND t.id != ?
        ORDER BY t.paper_count DESC LIMIT 12;
        """,
        (tid, tid, tid),
    ).fetchall()

    ds_rows = conn.execute(
        """
        SELECT dataset_name, dataset_slug, paper_count, best_model, best_paper, pwc_url, hf_url
        FROM task_datasets WHERE task_id = ? ORDER BY paper_count DESC LIMIT 12;
        """,
        (tid,),
    ).fetchall()

    co_rows = conn.execute(
        """
        SELECT tc.co_task_id, tc.co_task_slug, tc.co_task_name, tc.cooccur_count,
               COALESCE(t.area_name, '') AS area_name
        FROM task_cooccurs tc
        LEFT JOIN tasks t ON t.id = tc.co_task_id
        WHERE tc.task_id = ? ORDER BY tc.cooccur_count DESC LIMIT 10;
        """,
        (tid,),
    ).fetchall()

    lp_rows = conn.execute(
        """
        SELECT title, url, published, citations, methods_json
        FROM task_top_papers WHERE task_id = ? ORDER BY rank_idx ASC LIMIT 8;
        """,
        (tid,),
    ).fetchall()

    landmark_papers: list[LocalPaperRef] = []
    for lp in lp_rows:
        try:
            m_list = json.loads(lp["methods_json"] or "[]")
            if not isinstance(m_list, list):
                m_list = []
        except ValueError:
            m_list = []
        landmark_papers.append(
            LocalPaperRef(
                title=lp["title"],
                url=sanitize_external_url(lp["url"]),
                published=lp["published"] or None,
                citations=int(lp["citations"] or 0),
                methods=[str(m) for m in m_list],
            )
        )

    pwc_slug = row["slug"] or tid
    return TaskDetail(
        id=tid,
        slug=row["slug"],
        name=row["name"],
        area_name=row["area_name"],
        parent_id=row["parent_id"],
        parent_name=row["parent_name"],
        level=int(row["level"]),
        full_path=row["full_path"],
        is_leaf=bool(row["is_leaf"]),
        subdivisions_count=int(row["subdivisions_count"]),
        paper_count=int(row["paper_count"]),
        benchmark_count=int(row["benchmark_count"]),
        evaluation_count=int(row["evaluation_count"]),
        keywords=_split_keywords(row["keywords"] or ""),
        description=row["description"] or "",
        image_credit=row["image_credit"] or "",
        top_methods=top_methods,
        children=[to_ref(c) for c in child_rows],
        sisters=[to_ref(s) for s in sister_rows],
        related_tasks=[to_ref(rel) for rel in related_rows],
        datasets=[
            TaskDatasetRef(
                name=d["dataset_name"],
                slug=d["dataset_slug"],
                paper_count=int(d["paper_count"]),
                best_model=d["best_model"],
                best_paper=d["best_paper"],
                pwc_url=sanitize_external_url(d["pwc_url"]),
                hf_url=sanitize_external_url(d["hf_url"]),
            )
            for d in ds_rows
        ],
        co_tasks=[
            TaskCoOccurRef(
                id=c["co_task_id"],
                slug=c["co_task_slug"],
                name=c["co_task_name"],
                area_name=c["area_name"],
                cooccur_count=int(c["cooccur_count"]),
            )
            for c in co_rows
        ],
        landmark_papers=landmark_papers,
        pwc_url=sanitize_external_url(f"{PWC_API_ORIGIN}/tasks/{pwc_slug}"),
    )


def list_methods(
    conn: sqlite3.Connection,
    *,
    query: str = "",
    area: str | None = None,
    common_only: bool = False,
    year_min: int | None = None,
    year_max: int | None = None,
    sort_by: str = "paper_count",
    limit: int = 700,
) -> list[MethodListItem]:
    """Return filtered, sorted methods catalog hydrated with cross-task counts."""
    clauses: list[str] = []
    params: list = []
    if query:
        q_like = f"%{query.strip().lower()}%"
        clauses.append(
            "(LOWER(m.name) LIKE ? OR LOWER(m.full_name) LIKE ? OR LOWER(m.keywords) LIKE ? OR LOWER(m.description) LIKE ?)"
        )
        params.extend([q_like, q_like, q_like, q_like])
    if area:
        clauses.append("m.area_name = ?")
        params.append(area)
    if year_min is not None:
        clauses.append("m.introduced_year >= ?")
        params.append(year_min)
    if year_max is not None:
        clauses.append("m.introduced_year <= ?")
        params.append(year_max)
    if common_only:
        clauses.append("COALESCE(tc.cnt, 0) >= 2")

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "paper_count": "m.paper_count DESC, m.name ASC",
        "year_desc": "COALESCE(m.introduced_year, 0) DESC, m.paper_count DESC",
        "year_asc": "COALESCE(m.introduced_year, 9999) ASC, m.paper_count DESC",
        "name": "m.name ASC",
        "tasks_count": "tasks_count DESC, m.paper_count DESC",
    }
    order_sql = order_map.get(sort_by, "m.paper_count DESC, m.name ASC")
    params.append(limit)

    rows = conn.execute(
        f"""
        SELECT m.id, m.name, m.slug, m.full_name, m.area_name, m.introduced_year,
               m.source_paper_title, m.source_url, m.keywords, m.paper_count, m.description,
               COALESCE(tc.cnt, 0) AS tasks_count
        FROM methods m
        LEFT JOIN (
            SELECT method_slug, COUNT(*) AS cnt
            FROM task_methods
            GROUP BY method_slug
        ) tc ON tc.method_slug = m.slug
        {where}
        ORDER BY {order_sql}
        LIMIT ?;
        """,
        tuple(params),
    ).fetchall()

    items: list[MethodListItem] = []
    for r in rows:
        tcnt = int(r["tasks_count"] or 0)
        items.append(
            MethodListItem(
                id=r["id"],
                name=r["name"],
                slug=r["slug"],
                full_name=r["full_name"],
                area_name=r["area_name"] or "General",
                introduced_year=r["introduced_year"],
                source_paper_title=r["source_paper_title"] or "",
                source_url=sanitize_external_url(r["source_url"]),
                paper_count=int(r["paper_count"]),
                description=r["description"] or "",
                keywords=_split_keywords(r["keywords"] or ""),
                tasks_count=tcnt,
                is_common=tcnt >= 2,
            )
        )
    return items


def get_method_detail(conn: sqlite3.Connection, slug: str) -> MethodDetail | None:
    """Retrieve complete method record by slug, with task usage and method graph neighbors."""
    row = conn.execute(
        """
        SELECT id, name, slug, full_name, area_name, introduced_year,
               source_paper_title, source_url, keywords, aliases_json, paper_count, description
        FROM methods WHERE slug = ? LIMIT 1;
        """,
        (slug,),
    ).fetchone()
    if not row:
        return None

    task_rows = conn.execute(
        """
        SELECT tm.task_id, t.slug AS task_slug, t.name AS task_name,
               t.area_name, tm.paper_mentions, t.paper_count AS task_paper_count
        FROM task_methods tm
        JOIN tasks t ON t.id = tm.task_id
        WHERE tm.method_slug = ?
        ORDER BY tm.paper_mentions DESC, t.paper_count DESC;
        """,
        (slug,),
    ).fetchall()

    ref_out = conn.execute(
        """
        SELECT m.slug, m.name, m.introduced_year, m.paper_count
        FROM method_links ml
        JOIN methods m ON m.slug = ml.target_slug
        WHERE ml.source_slug = ?
        ORDER BY m.paper_count DESC;
        """,
        (slug,),
    ).fetchall()

    ref_in = conn.execute(
        """
        SELECT m.slug, m.name, m.introduced_year, m.paper_count
        FROM method_links ml
        JOIN methods m ON m.slug = ml.source_slug
        WHERE ml.target_slug = ?
        ORDER BY m.paper_count DESC LIMIT 12;
        """,
        (slug,),
    ).fetchall()

    co_rows = conn.execute(
        """
        SELECT m.slug, m.name, m.introduced_year, m.paper_count, COUNT(*) AS shared
        FROM task_methods tm1
        JOIN task_methods tm2 ON tm1.task_id = tm2.task_id AND tm2.method_slug != tm1.method_slug
        JOIN methods m ON m.slug = tm2.method_slug
        WHERE tm1.method_slug = ?
        GROUP BY m.slug, m.name, m.introduced_year, m.paper_count
        ORDER BY shared DESC, m.paper_count DESC
        LIMIT 10;
        """,
        (slug,),
    ).fetchall()

    try:
        aliases = json.loads(row["aliases_json"] or "[]")
        if not isinstance(aliases, list):
            aliases = []
    except ValueError:
        aliases = []

    def to_mref(r: sqlite3.Row) -> MethodRef:
        return MethodRef(
            slug=r["slug"],
            name=r["name"],
            introduced_year=r["introduced_year"],
            paper_count=int(r["paper_count"]),
        )

    return MethodDetail(
        id=row["id"],
        name=row["name"],
        slug=row["slug"],
        full_name=row["full_name"],
        area_name=row["area_name"] or "General",
        introduced_year=row["introduced_year"],
        source_paper_title=row["source_paper_title"] or "",
        source_url=sanitize_external_url(row["source_url"]),
        paper_count=int(row["paper_count"]),
        description=row["description"] or "",
        keywords=_split_keywords(row["keywords"] or ""),
        aliases=[str(a) for a in aliases[:10]],
        tasks_count=len(task_rows),
        is_common=len(task_rows) >= 2,
        tasks=[
            MethodTaskRef(
                task_id=tr["task_id"],
                task_slug=tr["task_slug"],
                task_name=tr["task_name"],
                area_name=tr["area_name"],
                paper_mentions=int(tr["paper_mentions"]),
                task_paper_count=int(tr["task_paper_count"]),
            )
            for tr in task_rows
        ],
        referenced_methods=[to_mref(r) for r in ref_out],
        referenced_by=[to_mref(r) for r in ref_in],
        cooccurring_methods=[to_mref(r) for r in co_rows],
        pwc_url=sanitize_external_url(f"{PWC_API_ORIGIN}/methods/{row['slug']}"),
    )


def get_methods_analytics(conn: sqlite3.Connection) -> MethodsAnalyticsResponse:
    """Return method timeline (by introduced_year), top cross-task hubs, and area breakdown."""
    all_methods = list_methods(conn, limit=1000)
    by_year: dict[int, list[MethodListItem]] = defaultdict(list)
    by_area: dict[str, int] = defaultdict(int)
    for m in all_methods:
        by_area[m.area_name] += 1
        if m.introduced_year:
            by_year[m.introduced_year].append(m)

    timeline = [
        YearBucket(
            year=year,
            count=len(ms),
            top_methods=[x.name for x in sorted(ms, key=lambda i: i.paper_count, reverse=True)[:4]],
        )
        for year, ms in sorted(by_year.items())
    ]

    top_hubs = sorted(
        [m for m in all_methods if m.tasks_count > 0],
        key=lambda m: (m.tasks_count, m.paper_count),
        reverse=True,
    )[:25]

    area_breakdown = [
        {"area": k, "count": v}
        for k, v in sorted(by_area.items(), key=lambda kv: kv[1], reverse=True)
    ]

    return MethodsAnalyticsResponse(
        timeline=timeline,
        top_hubs=top_hubs,
        area_breakdown=area_breakdown,
    )


def get_task_method_matrix(
    conn: sqlite3.Connection,
    *,
    area: str | None = None,
    max_tasks: int = 18,
    max_methods: int = 18,
) -> MatrixResponse:
    """Compute Task x Method co-occurrence heatmap and Jaccard task similarity pairs."""
    if area:
        task_rows = conn.execute(
            """
            SELECT t.id, t.name, t.area_name, t.paper_count
            FROM tasks t
            WHERE t.area_name = ? AND EXISTS (SELECT 1 FROM task_methods tm WHERE tm.task_id = t.id)
            ORDER BY t.paper_count DESC LIMIT ?;
            """,
            (area, max_tasks),
        ).fetchall()
    else:
        task_rows = conn.execute(
            """
            SELECT t.id, t.name, t.area_name, t.paper_count
            FROM tasks t
            WHERE EXISTS (SELECT 1 FROM task_methods tm WHERE tm.task_id = t.id)
            ORDER BY t.paper_count DESC LIMIT ?;
            """,
            (max_tasks,),
        ).fetchall()

    if not task_rows:
        return MatrixResponse(tasks=[], methods=[], similar_pairs=[])

    task_ids = [r["id"] for r in task_rows]
    placeholders = ",".join("?" for _ in task_ids)

    tm_rows = conn.execute(
        f"""
        SELECT tm.task_id, tm.method_slug, tm.method_name, tm.paper_mentions, m.introduced_year
        FROM task_methods tm
        LEFT JOIN methods m ON m.slug = tm.method_slug
        WHERE tm.task_id IN ({placeholders});
        """,
        tuple(task_ids),
    ).fetchall()

    method_mentions: dict[str, dict[str, int]] = defaultdict(dict)
    method_info: dict[str, tuple[str, int | None]] = {}
    for r in tm_rows:
        method_mentions[r["method_slug"]][r["task_id"]] = int(r["paper_mentions"])
        if r["method_slug"] not in method_info:
            method_info[r["method_slug"]] = (r["method_name"], r["introduced_year"])

    top_method_slugs = [
        slug
        for slug, _ in sorted(
            method_mentions.items(),
            key=lambda kv: (len(kv[1]), sum(kv[1].values())),
            reverse=True,
        )
    ][:max_methods]

    tasks = [
        MatrixTaskCol(
            task_id=r["id"],
            task_name=r["name"],
            area_name=r["area_name"],
            paper_count=int(r["paper_count"]),
        )
        for r in task_rows
    ]
    methods = [
        MatrixMethodRow(
            method_slug=mslug,
            method_name=method_info[mslug][0],
            tasks_count=len(method_mentions[mslug]),
            introduced_year=method_info[mslug][1],
            counts=[method_mentions[mslug].get(tid, 0) for tid in task_ids],
        )
        for mslug in top_method_slugs
    ]

    # Compute Jaccard similarity across all tasks with methods
    all_tm = conn.execute(
        """
        SELECT tm.task_id, t.name AS task_name, t.area_name, tm.method_name
        FROM task_methods tm
        JOIN tasks t ON t.id = tm.task_id
        """
        + (" WHERE t.area_name = ?" if area else ""),
        ((area,) if area else ()),
    ).fetchall()

    task_method_sets: dict[str, set[str]] = defaultdict(set)
    task_meta: dict[str, tuple[str, str]] = {}
    for r in all_tm:
        task_method_sets[r["task_id"]].add(r["method_name"])
        task_meta[r["task_id"]] = (r["task_name"], r["area_name"])

    tids_all = list(task_method_sets.keys())
    pairs: list[TaskSimilarityPair] = []
    for i in range(len(tids_all)):
        a = tids_all[i]
        set_a = task_method_sets[a]
        for j in range(i + 1, len(tids_all)):
            b = tids_all[j]
            set_b = task_method_sets[b]
            inter = sorted(set_a & set_b)
            if len(inter) < 2:
                continue
            union_len = len(set_a | set_b)
            jacc = round(len(inter) / union_len, 3) if union_len else 0.0
            pairs.append(
                TaskSimilarityPair(
                    task_a_id=a,
                    task_a_name=task_meta[a][0],
                    task_a_area=task_meta[a][1],
                    task_b_id=b,
                    task_b_name=task_meta[b][0],
                    task_b_area=task_meta[b][1],
                    shared_methods=inter,
                    jaccard=jacc,
                )
            )
    pairs.sort(key=lambda p: (p.jaccard, len(p.shared_methods)), reverse=True)

    return MatrixResponse(
        tasks=tasks,
        methods=methods,
        similar_pairs=pairs[:25],
    )


def search_entities(conn: sqlite3.Connection, query: str, limit: int = 20) -> SearchResponse:
    """Search across areas, tasks, and methods using parameterized LIKE queries."""
    cleaned = query.strip()
    if not cleaned:
        return SearchResponse(query=query, results=[])

    q_like = f"%{cleaned.lower()}%"
    results: list[SearchResultItem] = []

    area_rows = conn.execute(
        """
        SELECT a.name, COALESCE(SUM(t.paper_count), 0) AS papers, COUNT(t.id) AS tcnt
        FROM areas a LEFT JOIN tasks t ON t.area_name = a.name
        WHERE LOWER(a.name) LIKE ?
        GROUP BY a.name;
        """,
        (q_like,),
    ).fetchall()
    for a in area_rows:
        results.append(
            SearchResultItem(
                node_id=f"AREA::{a['name']}",
                entity_type="area",
                entity_id=a["name"],
                label=a["name"],
                subtitle=f"Research Area · {a['tcnt']} tasks",
                area_name=a["name"],
                paper_count=int(a["papers"]),
            )
        )

    task_rows = conn.execute(
        """
        SELECT id, name, area_name, level, full_path, paper_count
        FROM tasks
        WHERE LOWER(name) LIKE ? OR LOWER(keywords) LIKE ?
        ORDER BY paper_count DESC LIMIT ?;
        """,
        (q_like, q_like, limit),
    ).fetchall()
    for t in task_rows:
        results.append(
            SearchResultItem(
                node_id=f"TASK::{t['id']}",
                entity_type="task",
                entity_id=t["id"],
                label=t["name"],
                subtitle=f"Task L{t['level']} · {t['full_path']}",
                area_name=t["area_name"],
                paper_count=int(t["paper_count"]),
            )
        )

    method_rows = conn.execute(
        """
        SELECT slug, name, full_name, area_name, introduced_year, paper_count
        FROM methods
        WHERE LOWER(name) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(keywords) LIKE ?
        ORDER BY paper_count DESC LIMIT ?;
        """,
        (q_like, q_like, q_like, limit),
    ).fetchall()
    for m in method_rows:
        yr = f" ({m['introduced_year']})" if m["introduced_year"] else ""
        results.append(
            SearchResultItem(
                node_id=f"METHOD::{m['slug']}",
                entity_type="method",
                entity_id=m["slug"],
                label=m["name"],
                subtitle=f"Method{yr} · {m['full_name']}",
                area_name=m["area_name"] or "General",
                paper_count=int(m["paper_count"]),
            )
        )

    results.sort(key=lambda r: r.paper_count, reverse=True)
    return SearchResponse(query=cleaned, results=results[:limit])

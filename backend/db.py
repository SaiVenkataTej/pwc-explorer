"""SQLite data layer: schema management, parameterized queries, offline seeding, and atomic live upsert."""

from __future__ import annotations

import csv
import hashlib
import json
import re
import sqlite3
import time
from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from backend.config import (
    DATA_DIR,
    DB_PATH,
    SEED_DIR,
    SEED_METHODS_CSV,
    SEED_TASK_DEEP_JSON,
    SEED_TASK_METHODS_JSON,
    SEED_TAXONOMY_CSV,
    ensure_within_dir,
)
from backend.observability import record_db_query
from backend.security import sanitize_external_url, sanitize_text

_METHOD_LINK_RE = re.compile(r"/methods/([a-zA-Z0-9_-]{1,80})")
_TASK_LINK_RE = re.compile(r"/tasks/([a-zA-Z0-9_-]{1,80})")
_SLUGIFY_RE = re.compile(r"[^a-z0-9]+")

AREA_DESCRIPTIONS_DEFAULT: dict[str, str] = {
    "Vision": "Computer vision, visual understanding, image/3D generation, segmentation, object detection, and multimodal perception.",
    "General": "Foundational AI paradigms including agents, reinforcement learning, reasoning, language modeling, robotics, and safety.",
    "Audio": "Speech recognition, audio generation, enhancement, source separation, music transcription, and spoken dialogue.",
    "Language": "Natural language processing, question answering, summarization, translation, information extraction, and text generation.",
    "Video": "Video understanding, action recognition, tracking, temporal modeling, and video synthesis.",
    "Other": "Domain-specific AI applications including healthcare, medical imaging, science, graphs, and tabular learning.",
}


def slugify(text: str) -> str:
    """Convert display name to URL-safe slug."""
    cleaned = _SLUGIFY_RE.sub("-", text.strip().lower()).strip("-")
    return cleaned or "unknown"


class TrackedConnection(sqlite3.Connection):
    """SQLite connection recording per-query execution durations for observability."""

    def execute(self, sql: str, parameters=(), /):
        if sql.lstrip().upper().startswith("PRAGMA"):
            return super().execute(sql, parameters)
        t0 = time.perf_counter()
        try:
            return super().execute(sql, parameters)
        finally:
            record_db_query((time.perf_counter() - t0) * 1000.0, sql)

    def executemany(self, sql: str, seq_of_parameters, /):
        t0 = time.perf_counter()
        try:
            return super().executemany(sql, seq_of_parameters)
        finally:
            record_db_query((time.perf_counter() - t0) * 1000.0, sql)


@contextmanager
def get_conn(db_path: Path = DB_PATH) -> Iterator[sqlite3.Connection]:
    """Open a WAL-mode SQLite connection with foreign keys enabled and timing hooks."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(
        str(db_path),
        timeout=15.0,
        check_same_thread=False,
        factory=TrackedConnection,
    )
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        yield conn
    finally:
        conn.close()


def create_schema(conn: sqlite3.Connection) -> None:
    """Create database tables and indexes idempotently."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS areas (
            id TEXT PRIMARY KEY,
            name TEXT UNIQUE NOT NULL,
            description TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            area_id TEXT NOT NULL,
            area_name TEXT NOT NULL,
            parent_id TEXT,
            parent_name TEXT NOT NULL,
            level INTEGER NOT NULL DEFAULT 1,
            full_path TEXT NOT NULL,
            is_leaf INTEGER NOT NULL DEFAULT 1,
            subdivisions_count INTEGER NOT NULL DEFAULT 0,
            paper_count INTEGER NOT NULL DEFAULT 0,
            benchmark_count INTEGER NOT NULL DEFAULT 0,
            evaluation_count INTEGER NOT NULL DEFAULT 0,
            keywords TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            image_credit TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_tasks_area ON tasks(area_name);
        CREATE INDEX IF NOT EXISTS idx_tasks_slug ON tasks(slug);
        CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);
        CREATE INDEX IF NOT EXISTS idx_tasks_papers ON tasks(paper_count DESC);
        CREATE INDEX IF NOT EXISTS idx_tasks_area_papers ON tasks(area_name, paper_count DESC);
        CREATE INDEX IF NOT EXISTS idx_tasks_area_level_papers ON tasks(area_name, level, paper_count DESC);
        CREATE INDEX IF NOT EXISTS idx_tasks_parent_papers ON tasks(parent_id, paper_count DESC);

        CREATE TABLE IF NOT EXISTS methods (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            area_id TEXT NOT NULL DEFAULT '',
            area_name TEXT NOT NULL DEFAULT 'General',
            introduced_year INTEGER,
            source_paper_title TEXT NOT NULL DEFAULT '',
            source_url TEXT NOT NULL DEFAULT '',
            keywords TEXT NOT NULL DEFAULT '',
            aliases_json TEXT NOT NULL DEFAULT '[]',
            paper_count INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_methods_slug ON methods(slug);
        CREATE INDEX IF NOT EXISTS idx_methods_papers ON methods(paper_count DESC);
        CREATE INDEX IF NOT EXISTS idx_methods_year ON methods(introduced_year);
        CREATE INDEX IF NOT EXISTS idx_methods_area_papers ON methods(area_name, paper_count DESC);

        CREATE TABLE IF NOT EXISTS task_methods (
            task_id TEXT NOT NULL,
            method_slug TEXT NOT NULL,
            method_name TEXT NOT NULL,
            paper_mentions INTEGER NOT NULL DEFAULT 1,
            introduced_year INTEGER,
            PRIMARY KEY (task_id, method_slug)
        );

        CREATE INDEX IF NOT EXISTS idx_tm_method ON task_methods(method_slug);
        CREATE INDEX IF NOT EXISTS idx_tm_task_mentions ON task_methods(task_id, paper_mentions DESC);
        CREATE INDEX IF NOT EXISTS idx_tm_method_mentions ON task_methods(method_slug, paper_mentions DESC);

        CREATE TABLE IF NOT EXISTS task_datasets (
            task_id TEXT NOT NULL,
            dataset_slug TEXT NOT NULL,
            dataset_name TEXT NOT NULL,
            paper_count INTEGER NOT NULL DEFAULT 0,
            best_model TEXT NOT NULL DEFAULT '',
            best_paper TEXT NOT NULL DEFAULT '',
            pwc_url TEXT NOT NULL DEFAULT '',
            hf_url TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (task_id, dataset_slug)
        );

        CREATE INDEX IF NOT EXISTS idx_td_task_papers ON task_datasets(task_id, paper_count DESC);

        CREATE TABLE IF NOT EXISTS task_cooccurs (
            task_id TEXT NOT NULL,
            co_task_id TEXT NOT NULL,
            co_task_slug TEXT NOT NULL,
            co_task_name TEXT NOT NULL,
            cooccur_count INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY (task_id, co_task_id)
        );

        CREATE INDEX IF NOT EXISTS idx_tc_task_count ON task_cooccurs(task_id, cooccur_count DESC);

        CREATE TABLE IF NOT EXISTS task_top_papers (
            task_id TEXT NOT NULL,
            rank_idx INTEGER NOT NULL,
            title TEXT NOT NULL,
            url TEXT NOT NULL DEFAULT '',
            published TEXT NOT NULL DEFAULT '',
            citations INTEGER NOT NULL DEFAULT 0,
            methods_json TEXT NOT NULL DEFAULT '[]',
            PRIMARY KEY (task_id, rank_idx)
        );

        CREATE TABLE IF NOT EXISTS method_links (
            source_slug TEXT NOT NULL,
            target_slug TEXT NOT NULL,
            PRIMARY KEY (source_slug, target_slug)
        );

        CREATE INDEX IF NOT EXISTS idx_method_links_target ON method_links(target_slug);

        CREATE TABLE IF NOT EXISTS task_links (
            source_task_id TEXT NOT NULL,
            target_task_id TEXT NOT NULL,
            PRIMARY KEY (source_task_id, target_task_id)
        );

        CREATE INDEX IF NOT EXISTS idx_task_links_target ON task_links(target_task_id);

        CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS papers_cache (
            task_id TEXT PRIMARY KEY,
            fetched_at REAL NOT NULL,
            payload_json TEXT NOT NULL
        );
        """
    )


def _rebuild_cross_links(conn: sqlite3.Connection) -> None:
    """Extract safe /methods/<slug> and /tasks/<slug> relationships from descriptions."""
    conn.execute("DELETE FROM method_links;")
    conn.execute("DELETE FROM task_links;")

    method_slugs = {
        row["slug"]
        for row in conn.execute("SELECT slug FROM methods;").fetchall()
    }
    method_rows = conn.execute("SELECT slug, description FROM methods;").fetchall()
    m_edges: list[tuple[str, str]] = []
    for row in method_rows:
        src = row["slug"]
        for match in _METHOD_LINK_RE.findall(row["description"] or ""):
            if match != src and match in method_slugs:
                m_edges.append((src, match))
    if m_edges:
        conn.executemany(
            "INSERT OR IGNORE INTO method_links (source_slug, target_slug) VALUES (?, ?);",
            m_edges,
        )

    task_rows = conn.execute("SELECT id, slug, description FROM tasks;").fetchall()
    slug_to_tid = {row["slug"]: row["id"] for row in task_rows}
    t_edges: list[tuple[str, str]] = []
    for row in task_rows:
        src_id = row["id"]
        for match in _TASK_LINK_RE.findall(row["description"] or ""):
            tgt_id = slug_to_tid.get(match)
            if tgt_id and tgt_id != src_id:
                t_edges.append((src_id, tgt_id))
    if t_edges:
        conn.executemany(
            "INSERT OR IGNORE INTO task_links (source_task_id, target_task_id) VALUES (?, ?);",
            t_edges,
        )


def _safe_int(value: object, default: int = 0) -> int:
    if value is None or value == "":
        return default
    try:
        return int(float(str(value)))
    except (ValueError, TypeError):
        return default


def _safe_nullable_int(value: object) -> int | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        parsed = int(float(str(value)))
        return parsed if 1900 <= parsed <= 2100 else None
    except (ValueError, TypeError):
        return None


def seed_from_local_snapshot(conn: sqlite3.Connection) -> None:
    """Populate SQLite deterministically from local CSV/JSON files."""
    tax_path = ensure_within_dir(SEED_TAXONOMY_CSV, SEED_DIR)
    methods_path = ensure_within_dir(SEED_METHODS_CSV, SEED_DIR)
    tm_path = ensure_within_dir(SEED_TASK_METHODS_JSON, SEED_DIR)
    deep_path = ensure_within_dir(SEED_TASK_DEEP_JSON, SEED_DIR)

    areas_seen: dict[str, str] = {}
    raw_task_dicts: list[dict[str, str]] = []
    if tax_path.exists():
        with tax_path.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                area_name = sanitize_text(row.get("area") or "Other", 60)
                if area_name not in areas_seen:
                    areas_seen[area_name] = slugify(area_name)
                raw_task_dicts.append(row)

    # Build name lookup so L2/L3 tasks resolve parent_id accurately
    by_area_name: dict[tuple[str, str], str] = {}
    by_name: dict[str, str] = {}
    for row in raw_task_dicts:
        area_name = sanitize_text(row.get("area") or "Other", 60)
        task_name = sanitize_text(row.get("task") or "", 180)
        task_id = sanitize_text(row.get("id") or row.get("slug") or "", 80)
        if task_id and task_name:
            by_area_name[(area_name, task_name)] = task_id
            by_name.setdefault(task_name, task_id)

    task_rows: list[tuple] = []
    for row in raw_task_dicts:
        area_name = sanitize_text(row.get("area") or "Other", 60)
        task_id = sanitize_text(row.get("id") or row.get("slug") or "", 80)
        task_name = sanitize_text(row.get("task") or "", 180)
        if not task_id or not task_name:
            continue
        task_slug = sanitize_text(row.get("slug") or slugify(task_name), 80)
        level = max(1, _safe_int(row.get("level"), 1))
        parent_name = sanitize_text(row.get("parent") or area_name, 180)
        parent_id: str | None = None
        if level > 1:
            parent_id = by_area_name.get((area_name, parent_name)) or by_name.get(parent_name)
            if parent_id == task_id:
                parent_id = None

        bench_val = row.get("benchmark_count")
        if bench_val is None or bench_val == "":
            bench_val = row.get("benchmarks_count")

        task_rows.append(
            (
                task_id,
                task_slug,
                task_name,
                areas_seen[area_name],
                area_name,
                parent_id,
                parent_name,
                level,
                sanitize_text(row.get("full_path") or f"{area_name} > {task_name}", 500),
                1 if str(row.get("is_leaf", "True")).lower() == "true" else 0,
                max(0, _safe_int(row.get("subdivisions_count"), 0)),
                max(0, _safe_int(row.get("paper_count"), 0)),
                max(0, _safe_int(bench_val, 0)),
                max(0, _safe_int(row.get("evaluation_count"), 0)),
                sanitize_text(row.get("keywords") or "", 600),
                sanitize_text(row.get("description") or "", 4000),
                "",
                "",
            )
        )

    method_rows: list[tuple] = []
    if methods_path.exists():
        with methods_path.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                m_id = sanitize_text(row.get("method_id") or "", 80)
                m_slug = sanitize_text(row.get("method_slug") or "", 100)
                m_name = sanitize_text(row.get("method_name") or "", 180)
                if not m_id or not m_slug or not m_name:
                    continue
                area_label = sanitize_text(
                    row.get("method_area") or row.get("method_category") or "General", 60
                )
                desc_text = sanitize_text(
                    row.get("full_description") or row.get("description") or "", 4000
                )
                src_url = sanitize_external_url(row.get("source_url")) or ""
                method_rows.append(
                    (
                        m_id,
                        m_name,
                        m_slug,
                        sanitize_text(row.get("method_full_name") or m_name, 220),
                        "",
                        area_label,
                        _safe_nullable_int(row.get("introduced_year")),
                        sanitize_text(row.get("source_paper_title") or "", 300),
                        src_url,
                        "",
                        "[]",
                        max(0, _safe_int(row.get("paper_count"), 0)),
                        desc_text,
                    )
                )

    tm_rows: list[tuple] = []
    if tm_path.exists():
        with tm_path.open("r", encoding="utf-8") as f:
            tm_payload = json.load(f)
        if isinstance(tm_payload, dict):
            for task_id, items in tm_payload.items():
                tid = sanitize_text(task_id, 80)
                if not isinstance(items, list):
                    continue
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    m_slug = sanitize_text(item.get("slug") or "", 100)
                    m_name = sanitize_text(item.get("name") or "", 180)
                    if not m_slug or not m_name:
                        continue
                    tm_rows.append(
                        (
                            tid,
                            m_slug,
                            m_name,
                            max(1, _safe_int(item.get("count"), 1)),
                            _safe_nullable_int(item.get("year")),
                        )
                    )

    ds_rows: list[tuple] = []
    co_rows: list[tuple] = []
    paper_rows: list[tuple] = []
    if deep_path.exists():
        with deep_path.open("r", encoding="utf-8") as f:
            deep_payload = json.load(f)
        if isinstance(deep_payload, dict):
            for tid_raw, bundle in deep_payload.items():
                if not isinstance(bundle, dict):
                    continue
                tid = sanitize_text(bundle.get("task_id") or tid_raw, 80)
                for ds in (bundle.get("datasets") or [])[:15]:
                    if not isinstance(ds, dict):
                        continue
                    dslug = sanitize_text(ds.get("slug") or slugify(ds.get("name") or ""), 120)
                    dname = sanitize_text(ds.get("name") or "", 200)
                    if not dslug or not dname:
                        continue
                    ds_rows.append(
                        (
                            tid,
                            dslug,
                            dname,
                            max(0, _safe_int(ds.get("paper_count"), 0)),
                            sanitize_text(ds.get("best_model") or "", 200),
                            sanitize_text(ds.get("best_paper") or "", 260),
                            sanitize_external_url(ds.get("pwc_url")) or "",
                            sanitize_external_url(ds.get("hf_url")) or "",
                        )
                    )
                for co in (bundle.get("co_tasks") or [])[:12]:
                    if not isinstance(co, dict):
                        continue
                    cid = sanitize_text(co.get("id") or "", 80)
                    cslug = sanitize_text(co.get("slug") or "", 100)
                    cname = sanitize_text(co.get("name") or "", 180)
                    if not cid or not cname or cid == tid:
                        continue
                    co_rows.append(
                        (
                            tid,
                            cid,
                            cslug,
                            cname,
                            max(1, _safe_int(co.get("count"), 1)),
                        )
                    )
                for idx, p in enumerate((bundle.get("top_papers") or [])[:10]):
                    if not isinstance(p, dict):
                        continue
                    title = sanitize_text(p.get("title") or "", 320)
                    if not title:
                        continue
                    methods_list = [
                        sanitize_text(m, 100)
                        for m in (p.get("methods") or [])[:10]
                        if m
                    ]
                    paper_rows.append(
                        (
                            tid,
                            idx,
                            title,
                            sanitize_external_url(p.get("url")) or "",
                            sanitize_text(p.get("published") or "", 32),
                            max(0, _safe_int(p.get("citations"), 0)),
                            json.dumps(methods_list),
                        )
                    )

    with conn:
        if task_rows:
            conn.execute("DELETE FROM task_methods;")
            conn.execute("DELETE FROM task_datasets;")
            conn.execute("DELETE FROM task_cooccurs;")
            conn.execute("DELETE FROM task_top_papers;")
            conn.execute("DELETE FROM tasks;")
        if method_rows:
            conn.execute("DELETE FROM methods;")
        if areas_seen:
            conn.execute("DELETE FROM areas;")
        for area_name, area_id in areas_seen.items():
            conn.execute(
                "INSERT OR REPLACE INTO areas (id, name, description) VALUES (?, ?, ?);",
                (area_id, area_name, AREA_DESCRIPTIONS_DEFAULT.get(area_name, "")),
            )
        conn.executemany(
            """
            INSERT OR REPLACE INTO tasks (
                id, slug, name, area_id, area_name, parent_id, parent_name, level,
                full_path, is_leaf, subdivisions_count, paper_count, benchmark_count,
                evaluation_count, keywords, description, image_credit, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            task_rows,
        )
        conn.executemany(
            """
            INSERT OR REPLACE INTO methods (
                id, name, slug, full_name, area_id, area_name, introduced_year,
                source_paper_title, source_url, keywords, aliases_json, paper_count, description
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            method_rows,
        )
        conn.executemany(
            """
            INSERT OR REPLACE INTO task_methods (
                task_id, method_slug, method_name, paper_mentions, introduced_year
            ) VALUES (?, ?, ?, ?, ?);
            """,
            tm_rows,
        )
        if ds_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO task_datasets (
                    task_id, dataset_slug, dataset_name, paper_count, best_model, best_paper, pwc_url, hf_url
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """,
                ds_rows,
            )
        if co_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO task_cooccurs (
                    task_id, co_task_id, co_task_slug, co_task_name, cooccur_count
                ) VALUES (?, ?, ?, ?, ?);
                """,
                co_rows,
            )
        if paper_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO task_top_papers (
                    task_id, rank_idx, title, url, published, citations, methods_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?);
                """,
                paper_rows,
            )
        _rebuild_cross_links(conn)
        conn.execute(
            "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('data_source', 'local_snapshot');"
        )


def _compute_seed_hash() -> str:
    """Compute a deterministic digest of local seed files to detect git-pulled updates."""
    h = hashlib.sha256()
    for p in (SEED_TAXONOMY_CSV, SEED_METHODS_CSV, SEED_TASK_METHODS_JSON, SEED_TASK_DEEP_JSON):
        if p.exists():
            h.update(p.name.encode("utf-8"))
            h.update(p.read_bytes())
    return h.hexdigest()[:16]


def init_db_and_seed(db_path: Path = DB_PATH) -> None:
    """Ensure SQLite schema exists, seed/refresh from local snapshot when needed, and analyze."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    current_seed_hash = _compute_seed_hash()
    with get_conn(db_path) as conn:
        create_schema(conn)
        count = conn.execute("SELECT COUNT(*) FROM tasks;").fetchone()[0]
        meta = {
            r["key"]: r["value"]
            for r in conn.execute("SELECT key, value FROM sync_meta;").fetchall()
        }
        needs_reseed = (
            count == 0
            or (
                meta.get("data_source") == "local_snapshot"
                and meta.get("seed_hash") != current_seed_hash
            )
        )
        if needs_reseed:
            seed_from_local_snapshot(conn)
            with conn:
                conn.execute(
                    "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('seed_hash', ?);",
                    (current_seed_hash,),
                )
        conn.execute("ANALYZE;")


def upsert_live_snapshot(
    conn: sqlite3.Connection,
    areas_raw: list[dict],
    tasks_raw: list[dict],
    methods_raw: list[dict],
) -> tuple[int, int, int]:
    """Atomically replace tasks/areas/methods from live PWC API while preserving task_methods links."""
    area_id_to_name: dict[str, str] = {}
    area_rows: list[tuple[str, str, str]] = []
    for a in areas_raw:
        aid = sanitize_text(a.get("id") or "", 40)
        aname = sanitize_text(a.get("name") or "Other", 60)
        adesc = sanitize_text(a.get("description") or AREA_DESCRIPTIONS_DEFAULT.get(aname, ""), 2000)
        if aid and aname:
            area_id_to_name[aid] = aname
            area_rows.append((aid, aname, adesc))

    by_id: dict[str, dict] = {}
    children_by_parent: dict[str, list[str]] = defaultdict(list)
    for t in tasks_raw:
        tid = sanitize_text(t.get("id") or "", 80)
        if not tid:
            continue
        by_id[tid] = t
        pid = t.get("parent_id")
        if pid is not None and str(pid).strip():
            children_by_parent[sanitize_text(pid, 80)].append(tid)

    def build_chain(tid: str) -> tuple[list[str], int, str | None]:
        names: list[str] = []
        visited: set[str] = set()
        cur: str | None = tid
        inferred_area_id: str | None = None
        while cur and cur in by_id and cur not in visited and len(visited) < 8:
            visited.add(cur)
            node = by_id[cur]
            names.append(sanitize_text(node.get("name") or cur, 180))
            if node.get("area_id"):
                inferred_area_id = sanitize_text(node.get("area_id"), 40)
            raw_pid = node.get("parent_id")
            cur = sanitize_text(raw_pid, 80) if raw_pid is not None and str(raw_pid).strip() else None
        names.reverse()
        return names, max(1, len(names)), inferred_area_id

    task_rows: list[tuple] = []
    for tid, t in by_id.items():
        name = sanitize_text(t.get("name") or "", 180)
        slug = sanitize_text(t.get("slug") or slugify(name), 80)
        chain, computed_level, inferred_aid = build_chain(tid)
        aid = sanitize_text(t.get("area_id") or inferred_aid or "", 40)
        aname = area_id_to_name.get(aid, "Other")
        raw_pid = t.get("parent_id")
        pid = sanitize_text(raw_pid, 80) if raw_pid is not None and str(raw_pid).strip() else None
        parent_name = (
            sanitize_text(by_id[pid].get("name") or aname, 180)
            if pid and pid in by_id
            else aname
        )
        api_level = _safe_nullable_int(t.get("level"))
        level = max(computed_level, (api_level + 1) if api_level is not None else 1)
        full_path = " > ".join([aname] + chain)
        child_count = len(children_by_parent.get(tid, []))
        is_leaf = 1 if child_count == 0 else 0
        task_rows.append(
            (
                tid,
                slug,
                name,
                aid,
                aname,
                pid,
                parent_name,
                level,
                sanitize_text(full_path, 500),
                is_leaf,
                child_count,
                max(0, _safe_int(t.get("paper_count"), 0)),
                max(0, _safe_int(t.get("benchmark_count"), 0)),
                max(0, _safe_int(t.get("evaluation_count"), 0)),
                sanitize_text(t.get("keywords") or "", 600),
                sanitize_text(t.get("description") or "", 4000),
                sanitize_text(t.get("image_credit") or "", 400),
                sanitize_text(t.get("updated_at") or "", 64),
            )
        )

    method_rows: list[tuple] = []
    for m in methods_raw:
        mid = sanitize_text(m.get("id") or "", 80)
        mslug = sanitize_text(m.get("slug") or "", 100)
        mname = sanitize_text(m.get("name") or "", 180)
        if not mid or not mslug or not mname:
            continue
        maid = sanitize_text(m.get("area_id") or "", 40)
        maname = area_id_to_name.get(
            maid, sanitize_text(m.get("collection_name") or "General", 60)
        )
        aliases_raw = m.get("aliases")
        aliases = (
            [sanitize_text(a, 100) for a in aliases_raw[:12] if a]
            if isinstance(aliases_raw, list)
            else []
        )
        safe_src_url = sanitize_external_url(m.get("source_url")) or ""
        method_rows.append(
            (
                mid,
                mname,
                mslug,
                sanitize_text(m.get("full_name") or mname, 220),
                maid,
                maname,
                _safe_nullable_int(m.get("introduced_year")),
                sanitize_text(m.get("source_title") or "", 300),
                safe_src_url,
                sanitize_text(m.get("keywords") or "", 600),
                json.dumps(aliases),
                max(0, _safe_int(m.get("paper_count"), 0)),
                sanitize_text(m.get("description") or "", 4000),
            )
        )

    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with conn:
        if area_rows:
            conn.execute("DELETE FROM areas;")
            conn.executemany(
                "INSERT INTO areas (id, name, description) VALUES (?, ?, ?);",
                area_rows,
            )
        if task_rows:
            conn.execute("DELETE FROM tasks;")
            conn.executemany(
                """
                INSERT INTO tasks (
                    id, slug, name, area_id, area_name, parent_id, parent_name, level,
                    full_path, is_leaf, subdivisions_count, paper_count, benchmark_count,
                    evaluation_count, keywords, description, image_credit, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                task_rows,
            )
        if method_rows:
            conn.execute("DELETE FROM methods;")
            conn.executemany(
                """
                INSERT INTO methods (
                    id, name, slug, full_name, area_id, area_name, introduced_year,
                    source_paper_title, source_url, keywords, aliases_json, paper_count, description
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                method_rows,
            )
        _rebuild_cross_links(conn)
        conn.execute(
            "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('data_source', 'live_api');"
        )
        conn.execute(
            "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('last_synced_at', ?);",
            (now_iso,),
        )
        conn.execute("ANALYZE;")

    tm_count = conn.execute("SELECT COUNT(*) FROM task_methods;").fetchone()[0]
    return len(task_rows), len(method_rows), tm_count

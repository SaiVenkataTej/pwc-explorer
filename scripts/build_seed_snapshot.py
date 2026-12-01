"""Build or refresh the offline seed snapshot in data/seed/ from paperswithcode.co."""

from __future__ import annotations

import argparse
import csv
import json
import re
import threading
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import httpx

BASE_URL = "https://paperswithcode.co/api/v1"
HEADERS = {"Accept": "application/json", "User-Agent": "PWC-Explorer-Snapshot/3.0"}
SEED_DIR = Path(__file__).resolve().parent.parent / "data" / "seed"
_METHOD_REF_RE = re.compile(r"\(/methods/([a-z0-9\-]+)\)")


def _get_json(client: httpx.Client, path: str, params: dict | None = None) -> dict | None:
    """Fetch JSON with brief retry on transient errors or rate limits."""
    for attempt in range(3):
        try:
            resp = client.get(f"{BASE_URL}{path}", params=params)
            if resp.status_code == 429:
                time.sleep(1.5 * (attempt + 1))
                continue
            if resp.status_code == 200:
                data = resp.json()
                return data if isinstance(data, dict) else None
            return None
        except (httpx.HTTPError, ValueError):
            time.sleep(0.5 * (attempt + 1))
    return None


def _paginate_all(client: httpx.Client, endpoint: str, items_per_page: int = 100) -> list[dict]:
    """Fetch all pages of a paginated PWC list endpoint."""
    items: list[dict] = []
    page = 1
    while True:
        payload = _get_json(client, f"/{endpoint}", params={"page": page, "items_per_page": items_per_page})
        results = (payload or {}).get("results") or []
        if not results:
            break
        items.extend(r for r in results if isinstance(r, dict))
        next_page = (payload or {}).get("next_page")
        if not next_page:
            break
        page = next_page
        time.sleep(0.05)
    return items


def fetch_areas_and_tasks(client: httpx.Client) -> tuple[dict[str, str], list[dict]]:
    """Fetch areas and full multi-level task hierarchy from /tasks/."""
    areas_payload = _get_json(client, "/areas/") or {}
    area_map = {str(a["id"]): str(a["name"]) for a in (areas_payload.get("results") or []) if "id" in a}
    raw_tasks = _paginate_all(client, "tasks/")
    by_id = {str(t["id"]): t for t in raw_tasks if "id" in t}

    child_counts: Counter[str] = Counter()
    for t in raw_tasks:
        if t.get("parent_id") is not None:
            child_counts[str(t["parent_id"])] += 1

    def resolve_lineage(task: dict) -> tuple[str, list[str]]:
        chain: list[dict] = []
        seen: set[str] = set()
        cur: dict | None = task
        area_name: str | None = None
        while cur is not None:
            cid = str(cur.get("id", ""))
            if cid in seen:
                break
            seen.add(cid)
            chain.append(cur)
            if not area_name and cur.get("area_id") is not None:
                area_name = area_map.get(str(cur["area_id"]))
            pid = cur.get("parent_id")
            cur = by_id.get(str(pid)) if pid is not None else None
        chain.reverse()
        return area_name or "Uncategorized", [str(n.get("name", "")).strip() for n in chain]

    tasks: list[dict] = []
    for t in raw_tasks:
        tid = str(t["id"])
        area_name, path_names = resolve_lineage(t)
        pid = t.get("parent_id")
        parent_name = by_id[str(pid)]["name"] if pid is not None and str(pid) in by_id else area_name
        sub_cnt = child_counts.get(tid, 0)
        desc = str(t.get("description") or "").replace("\n", " ").strip()
        tasks.append({
            "id": tid,
            "area": area_name,
            "level": len(path_names),
            "parent": parent_name,
            "parent_id": str(pid) if pid is not None else "",
            "task": str(t.get("name") or "").strip(),
            "slug": str(t.get("slug") or tid),
            "full_path": " > ".join([area_name] + path_names),
            "is_leaf": sub_cnt == 0,
            "subdivisions_count": sub_cnt,
            "paper_count": int(t.get("paper_count") or 0),
            "benchmark_count": int(t.get("benchmark_count") or 0),
            "evaluation_count": int(t.get("evaluation_count") or 0),
            "keywords": str(t.get("keywords") or ""),
            "description": desc[:260],
            "full_description": desc,
        })

    tasks.sort(key=lambda r: (r["area"], r["level"], -r["paper_count"]))
    return area_map, tasks


def fetch_methods(client: httpx.Client, area_map: dict[str, str]) -> list[dict]:
    """Fetch methods catalog with area labels and description cross-references."""
    raw_methods = _paginate_all(client, "methods/")
    slug_to_name = {str(m.get("slug", "")): str(m.get("name", "")) for m in raw_methods if m.get("slug")}

    methods: list[dict] = []
    for m in raw_methods:
        desc = str(m.get("description") or "").replace("\n", " ").strip()
        own_slug = str(m.get("slug") or "")
        seen = {own_slug}
        related: list[str] = []
        for s in _METHOD_REF_RE.findall(desc):
            if s in slug_to_name and s not in seen:
                related.append(slug_to_name[s])
                seen.add(s)
        aid = m.get("area_id")
        methods.append({
            "method_id": str(m.get("id", "")),
            "method_name": str(m.get("name") or "").strip(),
            "method_slug": own_slug,
            "method_full_name": str(m.get("full_name") or m.get("name") or "").strip(),
            "method_area": area_map.get(str(aid), "General") if aid is not None else "General",
            "introduced_year": m.get("introduced_year") or "",
            "source_paper_title": str(m.get("source_title") or ""),
            "source_url": str(m.get("source_url") or ""),
            "code_snippet_url": str(m.get("code_snippet_url") or ""),
            "paper_count": int(m.get("paper_count") or 0),
            "related_methods": "|".join(related),
            "description": desc[:320],
            "full_description": desc,
        })
    return methods


def _fetch_task_bundle(task: dict, papers_per_task: int = 25) -> dict:
    """Fetch top methods, co-occurring tasks, landmark papers, and datasets for one task."""
    tid = task["id"]
    method_counter: Counter[str] = Counter()
    method_meta: dict[str, dict] = {}
    co_counter: Counter[str] = Counter()
    co_meta: dict[str, dict] = {}
    top_papers: list[dict] = []

    with httpx.Client(headers=HEADERS, timeout=15.0) as client:
        papers_resp = _get_json(
            client, "/papers/", params={"task": tid, "items_per_page": papers_per_task, "ordering": "-stars"}
        )
        for paper in (papers_resp or {}).get("results") or []:
            if not isinstance(paper, dict):
                continue
            p_methods: list[str] = []
            for m in paper.get("methods") or []:
                if not isinstance(m, dict):
                    continue
                m_name = str(m.get("name") or "").strip()
                if m_name:
                    method_counter[m_name] += 1
                    p_methods.append(m_name)
                    method_meta.setdefault(m_name, {
                        "slug": str(m.get("slug") or ""),
                        "year": m.get("introduced_year"),
                        "source_title": str(m.get("source_title") or ""),
                    })
            for ct in paper.get("tasks") or []:
                if not isinstance(ct, dict):
                    continue
                ct_id = str(ct.get("id") or "")
                ct_name = str(ct.get("name") or "").strip()
                if ct_id and ct_id != tid and ct_name:
                    co_counter[ct_id] += 1
                    co_meta.setdefault(ct_id, {"id": ct_id, "name": ct_name, "slug": str(ct.get("slug") or ct_id)})
            if len(top_papers) < 6 and paper.get("title"):
                top_papers.append({
                    "title": str(paper.get("title") or ""),
                    "url": str(paper.get("url_abs") or ""),
                    "published": str(paper.get("published") or ""),
                    "citations": int(paper.get("citation_count") or 0),
                    "methods": p_methods[:6],
                })

        ds_resp = _get_json(client, "/datasets/", params={"task": tid, "items_per_page": 10})
        datasets = [
            {
                "name": str(d.get("name") or ""),
                "slug": str(d.get("slug") or ""),
                "paper_count": int(d.get("paper_count") or 0),
                "best_model": str(d.get("best_model_name") or ""),
                "best_paper": str(d.get("best_paper_title") or ""),
                "hf_url": str(d.get("hf_url") or ""),
                "pwc_url": str(d.get("pwc_url") or ""),
            }
            for d in ((ds_resp or {}).get("results") or [])[:10]
            if isinstance(d, dict)
        ]

    return {
        "task_id": tid,
        "slug": task["slug"],
        "task": task["task"],
        "methods": [
            {"name": n, **method_meta[n], "count": c}
            for n, c in method_counter.most_common(12)
        ],
        "co_tasks": [{**co_meta[cid], "count": c} for cid, c in co_counter.most_common(10)],
        "datasets": datasets,
        "top_papers": top_papers,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or refresh offline PWC seed snapshot.")
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Re-fetch methods, datasets/SOTA, and papers for all tasks (not just missing ones).",
    )
    args = parser.parse_args()

    SEED_DIR.mkdir(parents=True, exist_ok=True)
    with httpx.Client(headers=HEADERS, timeout=20.0) as client:
        print("Fetching areas & tasks...")
        area_map, tasks = fetch_areas_and_tasks(client)
        print(f"  -> {len(tasks)} tasks across {len(area_map)} areas")
        print("Fetching methods catalog...")
        methods = fetch_methods(client, area_map)
        print(f"  -> {len(methods)} methods")

    if not tasks or not methods:
        raise RuntimeError("Aborting snapshot update: upstream returned empty tasks or methods.")

    deep_path = SEED_DIR / "pwc_task_deep_data.json"
    existing_data: dict[str, dict] = json.loads(deep_path.read_text("utf-8")) if deep_path.exists() else {}
    deep_data: dict[str, dict] = dict(existing_data)

    sorted_tasks = sorted(tasks, key=lambda r: -r["paper_count"])
    pending = sorted_tasks if args.refresh else [t for t in sorted_tasks if t["id"] not in deep_data]

    if pending:
        mode_label = "Refreshing all" if args.refresh else "Enriching remaining"
        print(f"{mode_label} {len(pending)} tasks...")
        lock = threading.Lock()
        done = 0
        with ThreadPoolExecutor(max_workers=5) as pool:
            futs = {pool.submit(_fetch_task_bundle, t): t["id"] for t in pending}
            for fut in as_completed(futs):
                tid = futs[fut]
                try:
                    bundle = fut.result()
                except Exception as exc:
                    print(f"  Warning: failed to enrich task {tid}: {exc}")
                    continue
                with lock:
                    prev = existing_data.get(tid, {})
                    # Keep prior enriched data if transient upstream error returned empty lists
                    if not bundle["methods"] and prev.get("methods"):
                        bundle["methods"] = prev["methods"]
                    if not bundle["datasets"] and prev.get("datasets"):
                        bundle["datasets"] = prev["datasets"]
                    if not bundle["top_papers"] and prev.get("top_papers"):
                        bundle["top_papers"] = prev["top_papers"]
                    deep_data[tid] = bundle
                    done += 1
                    if done % 25 == 0 or done == len(pending):
                        deep_path.write_text(
                            json.dumps(deep_data, indent=2, sort_keys=True), encoding="utf-8"
                        )
                        print(f"  -> {done}/{len(pending)} enriched")

    deep_path.write_text(json.dumps(deep_data, indent=2, sort_keys=True), encoding="utf-8")
    (SEED_DIR / "pwc_task_methods.json").write_text(
        json.dumps(
            {tid: deep_data[tid].get("methods", []) for tid in sorted(deep_data)},
            indent=2,
            sort_keys=True,
        ),
        encoding="utf-8",
    )

    by_parent: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for t in tasks:
        by_parent[(t["area"], t["parent_id"])].append(t)

    tax_cols = [
        "id", "area", "level", "parent", "task", "slug", "full_path",
        "is_leaf", "subdivisions_count", "paper_count", "benchmark_count",
        "evaluation_count", "top_methods", "top_datasets",
        "structural_sisters", "cooccur_sisters", "keywords", "description",
    ]
    with (SEED_DIR / "pwc_deep_taxonomy.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=tax_cols)
        writer.writeheader()
        for t in tasks:
            bundle = deep_data.get(t["id"], {})
            sisters = [s["task"] for s in by_parent[(t["area"], t["parent_id"])] if s["id"] != t["id"]][:6]
            writer.writerow({
                **{k: t[k] for k in tax_cols if k in t},
                "top_methods": "; ".join(m["name"] for m in bundle.get("methods", [])[:6]),
                "top_datasets": "; ".join(d["name"] for d in bundle.get("datasets", [])[:5]),
                "structural_sisters": "; ".join(sisters),
                "cooccur_sisters": "; ".join(c["name"] for c in bundle.get("co_tasks", [])[:5]),
            })

    method_cols = [
        "method_id", "method_name", "method_slug", "method_full_name", "method_area",
        "introduced_year", "source_paper_title", "source_url", "code_snippet_url",
        "paper_count", "related_methods", "description", "full_description",
    ]
    with (SEED_DIR / "pwc_methods_catalog.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=method_cols)
        writer.writeheader()
        writer.writerows(methods)

    print(f"Snapshot saved under {SEED_DIR}")


if __name__ == "__main__":
    main()

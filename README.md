# PWC Explorer

Interactive AI research knowledge map, multi-level taxonomy browser, and methods observatory for [Papers With Code](https://paperswithcode.co), built with **FastAPI**, **SQLite**, and **React + TypeScript + Cytoscape**.

---

## Features

- **Multi-Level Task Taxonomy (`300+` tasks, `6` areas, `3` levels):** Progressive drill-down across `Vision`, `General`, `Audio`, `Language`, `Video`, and `Other` (Level-1 top tasks → Level-2 subtasks → Level-3 deep subtasks).
- **Methods & Cross-Task Hubs (`650+` methods, `200+` cross-task hubs):** Explore which methods solve each task, trace method-to-method lineage references, and inspect innovation timelines (`1952–2026`).
- **Sister Tasks & Similarity Analytics:** Surfaces structural siblings (same parent task), co-occurring companion tasks from papers, and Jaccard task-similarity pairs in the Cross-Task Matrix (`MatrixView`), plus BFS shortest-path bridging across domains.
- **Datasets, SOTA & Cached Papers:** Displays benchmark/dataset SOTA leaders, landmark papers, CSV exports, and SSRF-hardened live paper fetching (`15`-minute SQLite TTL cache) + live sync (`POST /api/sync`).
- **Four Interactive UI Views & Themes:** **Knowledge Map** (`Cytoscape` + `fcose`), **Taxonomy** (Miller columns / tree / table), **Methods**, **Cross-Task Matrix**, Global Command Search (`Ctrl/Cmd + K` or `/`), and 4 themes (`Obsidian`, `Astral`, `Emerald`, `Paper`).
- **SQLite Performance & Security Hardening:** 11-table SQLite WAL schema with 18 explicit composite/reverse indexes (`ANALYZE` + `EXPLAIN QUERY PLAN` verified), strict CSP/security headers, anti-CSRF validation, sliding-window rate limiting, SSRF URL filtering, and CSV formula-injection neutralization.
- **Observability & Resilience:** Structured JSON logging with `X-Request-ID` correlation, `X-Process-Time-Ms` / `X-DB-Time-Ms` / `X-DB-Queries` headers, `/api/metrics` latency statistics, bounded upstream retry/backoff, and stale-cache fallback.
- **Automated CI & Daily Scheduled Sync:** GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) plus daily **8:00 AM IST** (`02:30 UTC`) snapshot pulls ([`.github/workflows/daily-sync.yml`](.github/workflows/daily-sync.yml)).

---

## Project Structure

```text
pwc-explorer/
├── .github/workflows/
│   ├── ci.yml                     # Backend pytest + frontend lint, vitest, and build CI
│   └── daily-sync.yml             # Scheduled daily 8:00 AM IST PWC snapshot refresh
├── backend/
│   ├── config.py                  # Paths, SSRF allowlists, cloud host/proxy settings
│   ├── db.py                      # 11-table SQLite WAL schema, indexes, seed-hash auto-reseed
│   ├── graph_engine.py            # Graph builder, BFS shortest path, matrix & analytics
│   ├── main.py                    # FastAPI routes, middleware stack, SPA static server
│   ├── observability.py           # JSON structured logging, DB query timing, /api/metrics
│   ├── pwc_client.py              # Async httpx client with retry/backoff & TTL cache
│   ├── schemas.py                 # Pydantic v2 request/response models
│   └── security.py                # CSP headers, CSRF check, rate limiter, URL/CSV guards
├── data/
│   ├── seed/                      # Offline CSV/JSON seed snapshot (300+ tasks, 650+ methods)
│   └── pwc_explorer.db            # Local SQLite database (auto-created/seeded, git-ignored)
├── frontend/
│   ├── src/components/            # KnowledgeGraphView, TaxonomyView, MethodsView, MatrixView, InspectorDrawer, etc.
│   ├── src/lib/                   # API client, Cytoscape styles, safe markdown parser, themes
│   └── vite.config.ts             # Vite build + local /api dev proxy (:5173 -> :8000)
├── scripts/
│   └── build_seed_snapshot.py     # CLI utility to refresh data/seed/ from paperswithcode.co
├── tests/
│   ├── conftest.py                # Isolated temp-SQLite TestClient fixture
│   ├── test_api.py                # Functional API, drill-down, path, matrix, and sync tests
│   ├── test_api_failures.py       # Retry/timeout/502/504/409, observability, and index tests
│   └── test_security.py           # CSP, CSRF, path traversal, SQLi, SSRF, CSV, rate-limit tests
├── Dockerfile                     # Multi-stage Node 22 + Python 3.11 production container
├── .dockerignore
├── .gitignore
├── pytest.ini                     # Configures pythonpath=. and testpaths=tests
├── render.yaml                    # Render Blueprint for single-service Docker deploy
├── requirements.txt               # Python runtime & test dependencies
└── start.ps1                      # Build frontend (if needed) and start Uvicorn on :8000
```

---

## Setup & Running Locally

### First-Time Setup
```powershell
# 1. Python environment
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt

# 2. Frontend dependencies & production bundle
cd frontend
npm ci
npm run build
cd ..
```

### Quick Start (Single Server on `http://127.0.0.1:8000`)
```powershell
.\start.ps1
```
*(Or run directly: `.\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000`)*

### Development Mode (Hot Reload)
```powershell
# Terminal 1 — FastAPI backend (http://127.0.0.1:8000)
.\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload

# Terminal 2 — Vite dev server (http://127.0.0.1:5173, proxies /api -> :8000)
cd frontend
npm run dev
```

---

## API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/health` | `GET` | Liveness check (`{"status": "ok"}`) |
| `/api/metrics` | `GET` | Rolling per-route latency (`avg`, `p95`, `max`), DB timing, and SQLite index count |
| `/api/overview` | `GET` | Area summaries, level breakdown, and snapshot sync metadata |
| `/api/graph` | `GET` | Filtered or progressively drilled Knowledge Graph (`nodes` + `edges`) |
| `/api/graph/path` | `GET` | BFS shortest path across tasks, methods, and cross-links |
| `/api/tasks`, `/api/tasks/{id}` | `GET` | Filterable task catalog and detailed task inspector payload |
| `/api/tasks/{id}/papers` | `GET` | Top papers from `paperswithcode.co` with 15-minute SQLite TTL cache |
| `/api/methods`, `/api/methods/analytics`, `/api/methods/{slug}` | `GET` | Filterable methods catalog, timeline/hub analytics, and method detail |
| `/api/matrix` | `GET` | Task × Method co-occurrence matrix and Jaccard similarity pairs |
| `/api/search` | `GET` | Cross-entity search (`areas`, `tasks`, `methods`) |
| `/api/export/tasks.csv`, `/api/export/methods.csv` | `GET` | Formula-injection-safe CSV downloads |
| `/api/sync` | `POST` | CSRF-protected live snapshot sync from `paperswithcode.co` |

---

## Verification & Tests

```powershell
# Backend syntax & full test suite (26 tests: API, failure resilience, security, indexes)
.\venv\Scripts\python.exe -m compileall -q backend scripts tests
.\venv\Scripts\pytest.exe -v

# Frontend lint, unit tests (7 tests), and production build
cd frontend
npm run lint
npx vitest run
npm run build
cd ..
```

---

## Scheduled Data Refresh & Cloud Deployment

### Daily Morning Sync (8:00 AM IST)
- Triggered automatically at `02:30 UTC` (**08:00 AM IST**) via [`.github/workflows/daily-sync.yml`](.github/workflows/daily-sync.yml) (or manually via **Run workflow** in GitHub Actions).
- Runs `scripts/build_seed_snapshot.py --refresh`, verifies all `pytest` tests pass, and commits updated `data/seed/` files to `main` so connected cloud services auto-redeploy with fresh data.
- To refresh manually locally:
  ```powershell
  .\venv\Scripts\python.exe scripts\build_seed_snapshot.py --refresh
  ```

### Docker & Cloud Deployment
Build and run locally with Docker:
```powershell
docker build -t pwc-explorer .
docker run -p 8000:8000 pwc-explorer
```

Deployment support:
- **Render:** Included [`render.yaml`](render.yaml) deploys directly via **Blueprint** or **Web Service (Docker)** with `PWC_TRUST_PROXY=1` and `/api/health`.
- **Google Cloud Run / Railway / Fly.io / Hugging Face Spaces:** Deploy directly from [`Dockerfile`](Dockerfile). Host and proxy allowlists adapt automatically via `RENDER_EXTERNAL_HOSTNAME`, `K_SERVICE`, `RAILWAY_PUBLIC_DOMAIN`, `FLY_APP_NAME`, `SPACE_HOST`, or custom `PWC_ALLOWED_HOSTS` / `PWC_TRUST_PROXY`.

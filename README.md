# PWC Explorer

Interactive knowledge map, taxonomy browser, and methods observatory for [Papers With Code](https://paperswithcode.co), built with **FastAPI**, **SQLite**, and **React + TypeScript + Cytoscape**.

## Features

- **Multi-Level Task Taxonomy (310 tasks, 3 levels):** Browse Research Areas -> Top Tasks -> Sub-Tasks -> Deep Tasks, with progressive drill-down and search.
- **Methods & Cross-Task Hubs (676 methods):** Inspect which methods solve a task, explore method-to-method lineage links, and find common building-block methods bridging multiple domains.
- **Sister Task Discovery:** Surfaces structural siblings (same parent task), method-shared sisters, and paper co-occurring companion tasks.
- **Datasets, SOTA & Live Sync:** Includes benchmark/dataset SOTA summaries, cached landmark paper lookups, CSV exports, and live sync from `paperswithcode.co`.
- **Observability & Resilience:** Structured JSON logging with `X-Request-ID` correlation, per-request HTTP/SQLite timing headers (`X-Process-Time-Ms`, `X-DB-Time-Ms`, `X-DB-Queries`), `/api/metrics` latency stats, and bounded upstream retry/timeout handling.
- **CI/CD Ready:** GitHub Actions workflow in `.github/workflows/ci.yml` validating backend `pytest` + frontend `oxlint`, `vitest`, and `vite build`.

## Project Structure

```text
pwc-explorer/
├── backend/                # FastAPI API, SQLite data layer, graph engine, security hardening
├── frontend/               # React + TypeScript + Vite + Tailwind + Cytoscape SPA
├── data/
│   ├── seed/               # Offline snapshot CSV/JSON files used to seed SQLite
│   └── pwc_explorer.db     # Local SQLite database (auto-created/seeded on startup)
├── scripts/
│   └── build_seed_snapshot.py  # Optional utility to refresh data/seed/ from paperswithcode.co
├── tests/                  # Pytest API and security test suite
├── requirements.txt        # Python dependencies
└── start.ps1               # Build frontend (if needed) and launch the app
```

## Quick Start

### 1. Run via PowerShell script
```powershell
.\start.ps1
```
Then open `http://127.0.0.1:8000`.

### 2. Development mode (hot reload)
```powershell
# Backend (port 8000)
.\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload

# Frontend (port 5173, proxies /api -> 127.0.0.1:8000)
cd frontend
npm run dev
```

## Verification & Tests

```powershell
# Backend API & security tests
.\venv\Scripts\python.exe -m pytest

# Frontend lint, unit tests, and production build
cd frontend
npm run lint
npx vitest run
npm run build
```

## Refreshing Offline Seed Snapshot (Optional)
```powershell
.\venv\Scripts\python.exe scripts\build_seed_snapshot.py --refresh
```

An automated GitHub Actions schedule ([`.github/workflows/daily-sync.yml`](.github/workflows/daily-sync.yml)) runs every morning at **8:00 AM IST** (`02:30 UTC`), pulls fresh tasks/methods/datasets from `paperswithcode.co`, validates all `pytest` tests, and commits changes to `data/seed/` so your deployed app auto-updates daily.

## Docker & Cloud Deployment
Build and run locally with Docker:
```powershell
docker build -t pwc-explorer .
docker run -p 8000:8000 pwc-explorer
```

Supported deployment config:
- **Render:** Connect the GitHub repo as a **Blueprint** (`render.yaml` included) or Docker Web Service.
- **Google Cloud Run / Railway / Fly.io / Hugging Face Spaces:** Deploy directly from `Dockerfile`. Cloud hostnames are auto-allowed via platform env vars (`RENDER_EXTERNAL_HOSTNAME`, `K_SERVICE`, `RAILWAY_PUBLIC_DOMAIN`, `FLY_APP_NAME`, `SPACE_HOST`) or `PWC_ALLOWED_HOSTS`.

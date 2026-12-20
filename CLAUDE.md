# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

shoppy is a self-hosted shopping list for the homelab. It is offline-capable, live-synced between users, German-first with English support, and uses Authentik SSO.

**Read `docs/PLAN.md` before starting work.** It contains the settled decisions, data model, sync protocol, UX spec and the phase-by-phase build order. Implement phases in order, one branch and one PR per phase (`phase-N-<slug>`), and keep CI green.

Status: planning is done; no code exists yet. Start with Phase 0. Update this file as the commands below become real.

## Stack (summary; details in docs/PLAN.md)

- `backend/`: Python 3.14, FastAPI, SQLAlchemy 2 async + Alembic, SQLite (WAL) on `/data`, managed with **uv**. Runs as **one uvicorn worker** (the WebSocket broadcaster is in-process).
- `frontend/`: SvelteKit SPA (adapter-static) as a PWA, TypeScript, Tailwind, Paraglide i18n (`de` default, `en`), Dexie (IndexedDB), Lucide icons, managed with **pnpm**.
- One Docker image: the frontend build is served as static files by FastAPI. `compose.dev.yaml` runs with `AUTH_MODE=dev`.

## Architecture essentials

- **Local-first client.** The UI reads only from Dexie. Every action is applied optimistically, queued in the `outbox` table, and sent to `POST /api/ops`. The server pushes changes over `WS /api/ws?since=<cursor>` (the first message is the catch-up). `GET /api/sync?since=` is for the initial load and as a fallback. `seq` is global, so cursor gaps are normal. Newly joined lists are always sent in full.
- **Client-generated UUIDs**, a global server `seq` counter on every write, soft deletes (tombstones), idempotent ops (`processed_ops`), per-field last-write-wins in server arrival order. Do not hard-delete synced rows.
- An `item` row is a reusable product per list (saved defaults plus `status open|checked`). "Nur dieses Mal" edits go into `item.override`, which is cleared on check.
- Auth: the backend runs the OIDC code flow against Authentik and issues its own HttpOnly session cookie (also used by the WS). The SPA never handles tokens. `AUTH_MODE=dev` provides `/api/auth/dev-login?user=anna|ben` for tests and local work and is refused for non-local `PUBLIC_URL`s.
- Store logos are monogram badges in code. Real logos are only loaded from the mounted `/data/store-logos/`; never commit trademarked logos.

## Commands (planned; created in Phase 0)

```bash
# backend (from backend/)
uv sync
uv run uvicorn shoppy.main:app --reload            # API on :8000
uv run pytest                                      # all tests
uv run pytest tests/test_ops.py::test_idempotent   # single test
uv run ruff check . && uv run ruff format --check .
uv run alembic revision --autogenerate -m "msg"    # then review the migration
uv run alembic upgrade head

# frontend (from frontend/)
pnpm install
pnpm dev                                           # Vite on :5173, proxies /api + WS to :8000
pnpm test                                          # vitest
pnpm vitest run src/lib/quickadd/parser.test.ts    # single test file
pnpm check && pnpm lint
pnpm exec playwright test tests/e2e/quickadd.spec.ts

# full stack
docker compose -f compose.dev.yaml up --build      # http://localhost:8000, dev login
```

Add dependencies with `uv add` / `pnpm add` (latest versions; check that compiled packages install on Python 3.14).

## Testing in the browser

The user has a Brave browser connected through Claude in Chrome for manual frontend checks. Run the dev compose stack, open http://localhost:8000, and log in via dev login. Check the mobile width (~400 px), light and dark mode, and both languages. Automated multi-user and offline scenarios belong in Playwright (two browser contexts, `context.setOffline`).

## Conventions

- All UI text goes through Paraglide messages (German authored first; English must not miss keys).
- Conventional commits; never commit `.env`, `data/`, `*.db` or uploaded images.

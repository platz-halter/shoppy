# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

shoppy is a self-hosted shopping list for the homelab. It is offline-capable, live-synced between users, German-first with English support, and uses Authentik SSO.

**Read `docs/PLAN.md` before starting work.** It contains the settled decisions, data model, sync protocol, UX spec and the phase-by-phase build order. Implement phases in order, one branch and one PR per phase (`phase-N-<slug>`), and keep CI green.

Status: Phases 0-8 are done (scaffold, data model + sync API, WebSocket + client sync engine, main UI, PWA/offline shell, sharing + history, photos, Authentik OIDC + deployment docs, settings/install prompt/sheet gestures/quick-add polish). The spec and per-phase notes are in docs/PLAN.md. Open ideas are listed under "Later" there (custom stores, group by store, update prompt, axe pass). `release.yml` was pulled forward into Phase 7. Update this file when commands or architecture change.

## Stack (summary; details in docs/PLAN.md)

- `backend/`: Python 3.14, FastAPI, SQLAlchemy 2 async + Alembic, SQLite (WAL) on `/data`, managed with **uv**. Runs as **one uvicorn worker** (the WebSocket broadcaster is in-process).
- `frontend/`: SvelteKit SPA (adapter-static) as a PWA, TypeScript, Tailwind, Paraglide i18n (`de` default, `en`), Dexie (IndexedDB), Lucide icons, managed with **pnpm**.
- One Docker image: the frontend build is served as static files by FastAPI. `compose.dev.yaml` runs with `AUTH_MODE=dev`.

## Architecture essentials

- **Local-first client.** The UI reads only from Dexie. Every action is applied optimistically, queued in the `outbox` table, and sent to `POST /api/ops`. The server pushes changes over `WS /api/ws?since=<cursor>` (the first message is the catch-up). `GET /api/sync?since=` is for the initial load and as a fallback. `seq` is global, so cursor gaps are normal. Newly joined lists are always sent in full.
- **Client-generated UUIDs**, a global server `seq` counter on every write, soft deletes (tombstones), idempotent ops (`processed_ops`), per-field last-write-wins in server arrival order. Do not hard-delete synced rows.
- An `item` row is a reusable product per list (saved defaults plus `status open|checked`). "Nur dieses Mal" edits go into `item.override`, which is cleared on check.
- Auth: the backend runs the OIDC code flow against Authentik and issues its own HttpOnly session cookie (also used by the WS). The SPA never handles tokens. `AUTH_MODE=dev` provides `/api/auth/dev-login?user=anna|ben` for tests and local work and is refused for non-local `PUBLIC_URL`s.
- Backend layout: `models.py` (tables), `schemas.py` (op DTOs), `sync/ops.py` (op handlers + `normalize_name`), `sync/changes.py` (sync payload), `seed.py` (defaults, dev users), `routers/`, `auth/`. The app runs migrations and seeding in its lifespan; tests use `app.router.lifespan_context(app)` (see `tests/conftest.py`: `anna`/`ben` fixtures, `add_member` helper until Phase 5 adds member endpoints).
- All writes go through `Database.write_lock` (single process, SQLite single writer). State-changing `/api/*` requests need the header `X-Shoppy: 1`.
- Frontend sync code lives in `src/lib/sync/` (`engine.ts` = outbox/WS/catch-up, `local.ts` = optimistic reducers that must stay idempotent) and `src/lib/db/` (Dexie schema, row types). UI code should only read via `liveQuery` (see `src/lib/db/live.svelte.ts`) and write via `engine.enqueue(op)`. Dexie's `orderBy`/`where` only work on indexed fields (see `schema.ts`). Import alias paths need explicit extensions: `#lib/sync/index.js`, `#lib/util.js`. Clear input fields *before* awaiting `enqueue`, or fast typing loses entries.
- Live updates: `sync/broadcaster.py` wakes each WebSocket connection, which then runs `build_sync` with its own cursor (same path as catch-up). Any code that commits changes through another route than `/api/ops` (e.g. future member endpoints) must call `app.state.broadcaster.notify()`.
- UI structure: `src/routes/+layout.svelte` (boots the engine, login/offline gates, sidebar + mobile drawer), `routes/lists/[id]/+page.svelte` (the list screen), `src/lib/components/` (QuickAdd, ItemRow, ItemSheet, CategoryPicker, StoreBadge, ...). Pure logic with unit tests: `quickadd/` (parser, matcher, categorize, normalize), `grouping.ts` (grouping, `effective()` override merge). `actions.ts` turns intents into ops (`addFromInput` is serialised on purpose). Theme tokens are CSS variables in `routes/layout.css` (use `bg-surface`, `text-muted`, `border-line`, ...); dark follows the OS until Phase 8 adds the toggle. Svelte 5: `{@const}` is deprecated here, use helper functions/components. A global style must live in `@layer base` or it beats Tailwind utilities.
- Sharing/history (`routers/sharing.py`) are online-only REST endpoints, not sync ops: members, invites, `GET /api/users?q=` (only users with `last_login_at`, set in `create_session`), `GET /api/lists/{id}/events`. They return 404 to non-members, 403 to non-owners, 409 `last_owner`. Each commit calls `broadcaster.notify()`; members/removal reach clients through the normal sync (`removed_lists`). Frontend: `lib/api.ts` (REST helper), `ShareDialog.svelte`, `routes/invite/[token]`, `routes/lists/[id]/history`. In e2e, a second user must have logged in once before they can be found in the picker.
- Photos: `backend/src/shoppy/images.py` (Pillow: size/pixel caps, EXIF rotation baked in, metadata dropped, WebP 1600 px + 256 px thumb) and `routers/images.py` (upload is multipart with a client-chosen id, idempotent; files in `/data/images`; serving is member-checked, 404 for outsiders; delete tombstones the row and removes the files). Frontend `lib/uploads.ts`: photos go to `pending_uploads` first, are downscaled client-side, and upload only when online *and* the outbox is empty (the item must exist on the server); 4xx responses drop the upload with a toast. `PhotoStrip.svelte` is the sheet UI; the newest photo replaces the category circle in `ItemRow`.
- PWA: `src/service-worker.ts` is hand-written (SvelteKit 3 has no `$service-worker`; it uses `$app/manifest` + `$app/env`) and is excluded from tsconfig/eslint as Kit requires. It precaches the build and serves `/index.html` for every navigation; `/api/*` is never cached except `/api/images/*`. FastAPI sends `Cache-Control: no-cache` for the shell, service worker and manifest, and `immutable` for `/_app/immutable`. Service workers need HTTPS or localhost, so installability is only fully testable once deployed. In e2e wait for local commits (item visible) before reloading.
- OIDC (`auth/oidc.py`, only installed when `AUTH_MODE=oidc`): Authlib code flow + PKCE; flow state lives in a 10-minute signed `shoppy_oidc` cookie (Starlette `SessionMiddleware`, path `/api/auth`, keyed by `SESSION_SECRET`); the callback upserts the user by `sub`, then issues the normal `shoppy_session` cookie. Every failure redirects to `/?auth_error=state|denied|provider` (the `Login.svelte` screen shows it); `next` goes through `safe_next`. `Settings.check_oidc()` runs in the lifespan and aborts startup with a readable list of problems; `SESSION_SECRET_FILE`/`OIDC_CLIENT_SECRET_FILE` read Docker secrets. Tests (`tests/test_oidc.py`) use respx as a fake Authentik with joserfc-signed ID tokens. Deployment: `compose.yaml` takes everything from `.env` (`.env.example`), docs in `docs/deployment.md` + `docs/authentik.md`; `release.yml` publishes `ghcr.io/platz-halter/shoppy` on `v*` tags. Authentik needs a signing key on the provider (RS256), otherwise ID tokens are HS256 and cannot be verified.
- Preferences (`lib/prefs.ts`, `routes/settings`): locale strategy is `localStorage, baseLocale` (German unless chosen). Paraglide persists *whatever it resolved* into `PARAGLIDE_LOCALE`, so it cannot tell a choice from a default: an explicit choice sets our own marker `shoppy-lang-chosen`, and an inline script in `app.html` drops `PARAGLIDE_LOCALE` when the marker is missing (also cleans up old browser-language guesses). Server prefs (`/api/me`) are applied once on devices without the marker. `setLocale` reloads the page, so the PATCH is sent first. Theme: `shoppy-theme` in localStorage (`system` is stored explicitly; a missing key means "never chose", so the server value is applied) + `data-theme` set by the inline script before paint. The top bar (`<meta name="theme-color">`, set at runtime) deliberately uses the app surface colour (white / `#1d1a24`), not the brand purple, and follows light/dark including OS changes (`watchSystemTheme`). The manifest `theme_color` is static and also paints the Android navigation bar at the bottom, so it is black (`#000000`) for every theme; the icons stay purple. `engine.signOut()` ends the session, stops sync, wipes Dexie, and deletes the `images-v1` cache. e2e tests that change language/theme must restore them (all tests share user anna). `scripts/check-messages.mjs` (part of `pnpm lint`) fails on de/en key drift.
- Install prompt (`lib/install.svelte.ts`, `InstallBanner`, `InstallHowTo`): `beforeinstallprompt` is captured by an inline listener in `app.html` (`window.__shoppyInstall`) because it can fire before the app mounts. Native prompt where the event exists (Chromium), manual steps on iOS and Android Firefox. Chrome decides itself when to send the event (Brave and others may never do), so on Android the manual banner appears after `PROMPT_WAIT_MS` (4 s) without an event, and the settings entry is always there on Android. The page is installable per Chrome's own check (`Page.getInstallabilityErrors` is empty), so a missing prompt is a browser decision, not a manifest problem. Banner needs an item on the list, is hidden in standalone mode, and a dismissal lasts 30 days (`shoppy-install-dismissed`). Playwright cannot trigger the real event: tests dispatch a fake one. `viewport-fit=cover` is on, so bottom sheets pad with `env(safe-area-inset-bottom)`.
- Sheets and dialogs (`BottomSheet.svelte`, `lib/sheet.ts`, `lib/layers.ts`): item sheet, share dialog and how-to sheet share `BottomSheet` (overlay, handle, Esc, focus, slide transitions). `{@attach dismissable(...)}` adds drag-to-close with touch events (non-passive `touchmove` so it also stops pull-to-refresh; starts from the handle, or from the content only at `scrollTop === 0` and never on controls; closes past 120 px or on a flick) and sets `overscroll-behavior-y: none` on `<html>` while open. Open sheets are history entries via SvelteKit shallow routing (`openLayer`/`closeLayer`, `App.PageState` = `sheet | share | photo`), so Back closes the top layer; every close goes through `history.back()`, with a guard against double-closing. Read the open sheet from `page.state`, never from local state. e2e uses CDP touch events (`Input.dispatchTouchEvent`) for realistic drags.
- Quick-add dropdown (`QuickAdd.svelte`): rows are suggestions from `suggest()` (category icon, name via `MatchText` with the typed part in bold using `quickadd/highlight.ts`, quantity/brand/store badge, "zuletzt abgehakt · vor 2 Tagen", a Plus for checked items and "auf der Liste" for open ones) plus a last "add new" row that previews what Enter does (guessed category, parsed quantity and store). It is last on purpose: Arrow keys reach real suggestions first and Enter with nothing highlighted still adds the typed text. It is hidden when `findExact` finds the name. The panel height follows `visualViewport` so it stays above the mobile keyboard.
- Store logos are monogram badges in code. Real logos are only loaded from the mounted `/data/store-logos/`; never commit trademarked logos.

## Commands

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
pnpm test:unit --run                               # vitest once
pnpm vitest run src/lib/quickadd/parser.test.ts    # single test file
pnpm check && pnpm lint                            # svelte-check, prettier, eslint
pnpm build && pnpm exec playwright test            # e2e (*.e2e.ts in tests/e2e) runs against FastAPI serving build/
pnpm exec playwright test tests/e2e/smoke.e2e.ts   # single e2e file (build first)

# full stack
docker compose -f compose.dev.yaml up --build      # http://localhost:8000, dev login
make lint / make test / make e2e                   # shortcuts for the above
```

Add dependencies with `uv add` / `pnpm add` (latest versions; check that compiled packages install on Python 3.14).

## Testing in the browser

The user has a Brave browser connected through Claude in Chrome for manual frontend checks. Run the dev compose stack, open http://localhost:8000, and log in via dev login. Check the mobile width (~400 px), light and dark mode, and both languages. Automated multi-user and offline scenarios belong in Playwright (two browser contexts, `context.setOffline`). E2E runs with one worker (shared dev user + database) and German locale; use the `data-testid`s and helpers in `tests/e2e/helpers.ts`. The Brave window could not be resized, so phone width was checked with a 390 px iframe on the app page (same origin keeps the login).

## Conventions

- Frontend imports use the `#lib/...` alias (not `$lib`); generated Paraglide code is in `src/lib/paraglide` (gitignored, created by the Vite plugin). The app is a pure SPA (`ssr = false`, adapter-static with `index.html` fallback) and the locale strategy is localStorage → browser language → `de`.
- Backend env vars use the `SHOPPY_` prefix (`SHOPPY_AUTH_MODE`, `SHOPPY_DATA_DIR`, `SHOPPY_STATIC_DIR`, …); see `backend/src/shoppy/config.py`.
- All UI text goes through Paraglide messages (German authored first; English must not miss keys).
- Conventional commits; never commit `.env`, `data/`, `*.db` or uploaded images.

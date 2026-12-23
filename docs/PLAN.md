# shoppy – Implementation Plan

A self-hosted, offline-capable, multi-user shopping list for the homelab. German first, English second.

This document is the source of truth for architecture decisions and the build order. Work through the phases in order. Each phase is one branch and one PR (see [Workflow](#workflow)).

---

## 1. Decisions (settled; do not re-litigate without asking the user)

| Topic | Decision |
|---|---|
| Client | **PWA** built with **SvelteKit** (`adapter-static`, SPA fallback) + TypeScript. Installable on Android/iOS/desktop. One codebase covers "cross-platform, mobile and desktop". |
| Styling | Tailwind CSS (via `pnpm dlx sv add tailwindcss`), CSS custom properties for theme tokens. |
| i18n | Paraglide JS (`pnpm dlx sv add paraglide`). Default locale `de`, also `en`. All UI strings go through messages; no hard-coded text. |
| Icons | Lucide (`@lucide/svelte`, ISC license) for category and UI icons. |
| Local storage | IndexedDB via **Dexie**. The client is local-first: the UI reads only from Dexie and never waits on the network. |
| Offline shell | Service worker via `@vite-pwa/sveltekit` (Workbox): precache app shell, runtime-cache item images. |
| Backend | **Python 3.14**, **FastAPI**, SQLAlchemy 2 (async), Alembic, Pydantic v2, managed with **uv**. |
| Database | **SQLite** (WAL mode) on a Docker volume. Keep the SQL portable so Postgres stays possible later. |
| Live sync | WebSocket (`/api/ws`) with an in-process broadcaster. **Exactly one uvicorn worker.** Scaling out would need Redis pub/sub; out of scope. |
| Auth (prod) | Authentik via **OIDC authorization code flow + PKCE**, handled by the backend (Authlib). The backend sets its own opaque, HttpOnly session cookie. The SPA never sees tokens. The WebSocket uses the same cookie. |
| Auth (dev/test) | `AUTH_MODE=dev`: a `/api/auth/dev-login` endpoint with seeded fake users (`anna`, `ben`). Used by Playwright, the Brave browser testing, and local development. |
| Images | Uploaded to the backend and processed with Pillow: EXIF stripped, auto-rotated, re-encoded to WebP, full size ≤1600 px plus a 256 px thumbnail. Upload limit 10 MB. Stored on a volume at `/data/images`. |
| Store icons | **Colored monogram badges** shipped in code (no trademarked logos in the repo). The user can override them with their own SVG/PNG files in the mounted folder `/data/store-logos/<slug>.svg`. |
| Temporary edits | **One-time override.** Amount, brand, store or note can be overridden for the current purchase only. The override is cleared when the item is checked off, and the item goes back to its saved values. |
| Sharing | Both: (a) add a known user (anyone who has logged in via Authentik at least once) and (b) invite links (a token URL; whoever opens it and logs in joins the list). |
| Deployment | One multi-stage Docker image (Node builds the frontend, then a Python runtime serves the API and the static files) + `compose.yaml`. Published to GHCR by GitHub Actions. |
| Out of scope | Offers, recipes, ads, native app-store builds. |

**HTTPS is required in production**: service workers, PWA install, camera capture and OIDC all need a secure context. Production runs behind the homelab's TLS reverse proxy (Traefik/Caddy/NPM), which must forward WebSocket upgrades. `localhost` counts as secure for development.

**Python 3.14:** before adding any dependency with compiled parts (Pillow, pydantic-core, uvloop…), check that it installs on 3.14 (`uv add` succeeds / wheels exist). Always `uv add` / `pnpm add` the latest versions; do not pin versions from memory.

---

## 2. Repository layout

```
shoppy/
├── backend/
│   ├── pyproject.toml          # uv project; ruff + pytest config here
│   ├── alembic.ini
│   ├── alembic/                # migrations
│   ├── src/shoppy/
│   │   ├── main.py             # app factory, mounts static frontend, routers
│   │   ├── config.py           # pydantic-settings, all env vars
│   │   ├── db.py               # engine/session, SQLite pragmas (WAL, foreign_keys)
│   │   ├── models.py           # SQLAlchemy models
│   │   ├── schemas.py          # Pydantic DTOs
│   │   ├── auth/               # oidc.py, dev.py, sessions.py, deps.py
│   │   ├── sync/               # ops.py (apply mutations), changes.py, ws.py, broadcaster.py
│   │   ├── routers/            # lists.py, members.py, invites.py, images.py, catalog.py, me.py
│   │   ├── images.py           # Pillow processing
│   │   └── seed.py             # default categories, stores, dev users
│   └── tests/
├── frontend/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── db/             # Dexie schema + repositories
│   │   │   ├── sync/           # outbox, ws client, catch-up, conflict application
│   │   │   ├── quickadd/       # parser + matcher (pure functions, unit-tested)
│   │   │   ├── components/     # ItemRow, QuickAdd, ItemSheet, CategoryPicker, StoreBadge, …
│   │   │   └── theme/
│   │   ├── routes/             # /, /lists/[id], /lists/[id]/history, /settings, /invite/[token], /login
│   │   └── messages/           # paraglide: de.json, en.json
│   ├── tests/e2e/              # Playwright
│   └── static/                 # PWA icons, manifest assets
├── Dockerfile                  # multi-stage
├── compose.yaml                # production example
├── compose.dev.yaml            # dev: AUTH_MODE=dev, ports, bind mounts
├── Makefile                    # thin wrappers for the common commands
├── docs/
│   ├── PLAN.md                 # this file
│   ├── deployment.md           # env vars, reverse proxy, volumes, backups
│   └── authentik.md            # provider/application setup
└── .github/workflows/          # ci.yml, release.yml
```

---

## 3. Data model

All IDs are **UUIDv4 strings generated by the client** (so items can be created offline). Timestamps are UTC ISO 8601 and set by the server. Every synced table has `seq` (see §4) and soft delete via `deleted_at` (tombstones; never hard-delete synced rows).

**users**: `id`, `oidc_sub` (unique; `dev:<name>` in dev mode), `username`, `display_name`, `email`, `avatar_color`, `locale` (`de`/`en`), `theme` (`system`/`light`/`dark`), `created_at`, `last_login_at`.

**sessions**: `id` (random 32-byte token, stored hashed), `user_id`, `created_at`, `expires_at` (rolling 60 days, so phones stay logged in while offline), `user_agent`.

**lists**: `id`, `name`, `icon`, `color`, `owner_id`, `created_at`, `updated_at`, `deleted_at`, `seq`.

**list_members**: `list_id`, `user_id`, `role` (`owner` | `editor`), `added_by`, `added_at`, `deleted_at`, `seq`.

**invites**: `id`, `list_id`, `token` (url-safe random), `created_by`, `created_at`, `expires_at` (default 7 days), `max_uses` (default 1), `uses`, `revoked_at`.

**categories**: `id`, `list_id` (NULL = global default), `key` (stable slug, e.g. `milch_kaese`), `name_de`, `name_en` (custom categories use `name_de` only, shown for both locales), `icon` (Lucide name), `color`, `sort_order`, `deleted_at`, `seq`.

**stores**: `id`, `list_id` (NULL = global default), `slug`, `name`, `bg_color`, `fg_color`, `monogram`, `sort_order`, `deleted_at`, `seq`.

**items**: one row per distinct product in a list. It holds the saved defaults and is reused when the product is bought again, like "zuletzt abgehakt" in the screenshots.
- `id`, `list_id`, `name`, `name_norm` (server-computed: casefolded, `ä/ö/ü` → `ae/oe/ue`, other diacritics stripped, whitespace collapsed; so `Käse` = `kaese`. The client matcher may additionally be more lenient, e.g. `kase`)
- saved defaults: `quantity` (free text, e.g. `500 g`, `2`), `brand`, `store_id`, `note`, `category_id`
- `override` (JSON, nullable): `{quantity?, brand?, store_id?, note?}`, the one-time override
- `status`: `open` | `checked`
- `created_by`, `created_at`: first time the product was added to this list
- `added_by`, `added_at`: who put it on the list this time (set when it is created or re-added)
- `checked_by`, `checked_at`
- `updated_by`, `updated_at`, `deleted_at`, `seq`
- unique index on (`list_id`, `name_norm`) WHERE `deleted_at IS NULL`

**item_images**: `id`, `item_id`, `list_id` (denormalized so sync can filter by list), `uploaded_by`, `created_at`, `width`, `height`, `deleted_at`, `seq`. Files: `/data/images/<id>.webp` and `<id>_thumb.webp`. An item can have several images; the newest is the item's avatar.

**events** (audit/history feed, append-only): `id`, `list_id`, `item_id`, `user_id`, `type` (`added` | `readded` | `checked` | `unchecked` | `edited` | `override_set` | `override_cleared` | `deleted` | `image_added` | `member_joined` | …), `payload` (JSON with the changed fields and, for `checked`, the override in effect), `created_at`. This feeds the History view and "who did what".

**processed_ops**: `op_id` (PK), `user_id`, `applied_at`, `result_seq`. Used to make mutations idempotent. Prune rows older than 30 days.

**name_category_memory** (per user): `user_id`, `name_norm`, `category_id`, `updated_at`, `seq`. Remembers which category a product name got, so new lists auto-categorize. Synced to the user's own devices so suggestions work offline.

### Default categories (seed; mirror the screenshot's colored-circle style)

The key, German name and suggested Lucide icon are listed. Verify each icon name exists in the installed Lucide version and pick distinct, readable colors with ≥3:1 contrast for the white icon.

| key | de | en | icon |
|---|---|---|---|
| obst_gemuese | Obst & Gemüse | Fruit & Vegetables | `apple` / `carrot` |
| brot_backwaren | Brot & Backwaren | Bread & Bakery | `croissant` |
| milch_kaese | Milchprodukte & Käse | Dairy & Cheese | `milk` |
| fleisch_fisch | Fleisch, Wurst & Fisch | Meat & Fish | `drumstick` |
| tiefkuehl | Tiefkühl | Frozen | `snowflake` |
| konserven | Konserven & Fertiggerichte | Canned & Ready Meals | `soup` |
| nudeln_reis | Nudeln, Reis & Getreide | Pasta, Rice & Grains | `wheat` |
| backzutaten | Backzutaten | Baking | `cake-slice` |
| gewuerze_saucen | Gewürze, Öle & Saucen | Spices, Oils & Sauces | `flame` |
| fruehstueck | Frühstück & Aufstriche | Breakfast & Spreads | `egg-fried` |
| suesses_snacks | Süßes & Snacks | Sweets & Snacks | `candy` |
| getraenke | Getränke | Drinks | `cup-soda` |
| alkohol | Alkohol | Alcohol | `wine` |
| kaffee_tee | Kaffee & Tee | Coffee & Tea | `coffee` |
| drogerie | Drogerie & Kosmetik | Toiletries | `spray-can` |
| haushalt | Haushalt & Reinigung | Household | `house` |
| baby | Baby | Baby | `baby` |
| tierbedarf | Tierbedarf | Pets | `paw-print` |
| gesundheit | Gesundheit | Health | `pill` |
| sonstiges | Sonstiges | Other | `ellipsis` (grey, the default) |

Also seed a small German keyword map (`milch→milch_kaese`, `käse`, `joghurt`, `brot`, `apfel`, `bier`, `klopapier→haushalt`, …) used only when there is no memory for a name.

### Default stores (seed; monogram badges with approximate brand colors, which the user can adjust in settings)

| slug | name | monogram |
|---|---|---|
| rewe | REWE | R |
| edeka | EDEKA | E |
| denns | denn's Biomarkt | d |
| rossmann | Rossmann | R |
| dm | dm | dm |
| aldi | ALDI | A |

`GET /api/stores/<slug>/logo` serves `/data/store-logos/<slug>.(svg|png|webp)` if the file exists, otherwise 404. The frontend shows the logo if available and falls back to the monogram badge. Users can also add custom stores per list.

---

## 4. Sync protocol (core of the app; build it before the feature UI)

### Server-side ordering
- A single global integer counter `sync_seq` (one row in table `meta`) is incremented in the same transaction as every write. Each written row gets `seq = new value`. SQLite with one writer makes this trivially consistent.

### Writes: `POST /api/ops`
Body: `{ ops: Op[] }`, applied in order and each in its own transaction. Response: `{ results: [{op_id, status: "applied"|"duplicate"|"rejected", error?}], seq }`.

```ts
type Op =
  | { op_id, type: "list.create", list: {id, name, icon?, color?} }
  | { op_id, type: "list.update", list_id, fields: {name?, icon?, color?} }
  | { op_id, type: "list.delete", list_id }
  | { op_id, type: "item.create", item: {id, list_id, name, quantity?, brand?, store_id?, note?, category_id?} }
  | { op_id, type: "item.update", item_id, fields: Partial<{name, quantity, brand, store_id, note, category_id}> }
  | { op_id, type: "item.override", item_id, override: Partial<{quantity, brand, store_id, note}> | null }
  | { op_id, type: "item.check", item_id }
  | { op_id, type: "item.uncheck", item_id }   // undo, keeps override
  | { op_id, type: "item.readd", item_id }     // from "zuletzt abgehakt"
  | { op_id, type: "item.delete", item_id }
  | { op_id, type: "category.upsert" | "category.delete" | "store.upsert" | "store.delete", ... }
```

Rules:
- **Idempotency:** if `op_id` is in `processed_ops`, return `duplicate` and change nothing.
- **Authorization:** the user must be a member of the list; otherwise `rejected`.
- **Conflict rule: per-field last-write-wins in server arrival order.** `item.update` only touches the fields it names, so two people editing different fields never clash.
- `item.create` whose `(list_id, name_norm)` already exists (another device added "Milch" offline at the same time): do not create a duplicate. Treat it as `readd` (or a no-op if already open), return `applied`, and include an `alias: {client_id → existing_id}` in the result. The client rewrites its local row and any queued ops that reference the old id.
- `item.update` that renames to a `name_norm` already used by another live item in the list: `rejected` with error `name_exists`. The client rolls back and shows "Gibt es schon in der Liste".
- `item.uncheck` (undo) restores the override that was in effect when the item was checked (taken from the `checked` event payload).
- `item.check` on an already-checked item is a no-op (`applied`). `item.check` clears `override` and records the override that was in effect in the `checked` event payload.
- `item.readd`: `status=open`, `added_by/added_at` = current user/time, `override=NULL`, clears `checked_*`.
- Every applied op writes an `events` row.

### Reads: `GET /api/sync?since=<seq>`
Returns every row visible to the user with `seq > since` (lists, members, items, categories, stores, item_images, the users referenced by them, and the user's own `name_category_memory`) **including tombstones**, plus the current `seq`. The first sync uses `since=0`. If the user lost access to a list, include `{removed_lists: [id]}` so the client purges it.

**Newly joined lists:** for every list where the user's own membership row has `seq > since` and is not deleted, return that list's **full current state** (list, members, items, images, list-scoped categories and stores, referenced users), whatever the rows' `seq`. Otherwise a user who already has a cursor and then joins a list would see it empty, because its rows have older `seq` values.

Note: `seq` is global across all lists, so a user's cursor **will have gaps** (changes in lists they are not in). Gaps are normal and must not trigger anything.

### Live: `WS /api/ws`
- Cookie-authenticated, with an `Origin` check. The client connects with `WS /api/ws?since=<cursor>`.
- On connect the server **registers the connection with the broadcaster first**, then sends the catch-up (the same payload as `GET /api/sync?since=`) as the first message, then streams live changes. Messages are ordered on one socket, so nothing is lost between catch-up and live updates (duplicates are harmless because applying rows is idempotent).
- **Implementation (phase 2):** every connection keeps its own cursor. After a commit the broadcaster only *wakes* all connections; each one computes `build_sync(user, since=its cursor)` and sends `{type:"changes", ...}` if anything changed (the very first message is always sent, even if empty, to mark "caught up"). Catch-up and live updates are therefore the same code path, membership filtering and the full-state-on-join rule come for free, and bursts coalesce. Cost: one query per connected user per commit, which is fine for a homelab.
- Close codes (the socket is accepted first so the client can read them): `4401` = no valid session (client shows login, keeps the outbox), `4403` = bad Origin. The server pings every 25 s; the client reconnects with backoff when it hears nothing for 60 s.
- The client applies every message and sets `cursor = max(cursor, msg.seq)`. There is no gap detection: only a reconnect can lose messages, and reconnects always send `since`.
- `GET /api/sync` still exists for the initial load and as a fallback when the WebSocket can't connect.
- Heartbeat ping every 25 s; the client reconnects with exponential backoff (max 30 s) and also on `online` / `visibilitychange` events.

### Client (Dexie)
- Tables: `lists`, `members`, `items`, `categories`, `stores`, `images`, `users`, `name_memory`, `outbox`, `meta` (cursor, me), `pending_uploads` (image blobs).
- **Every user action:** (1) apply optimistically to Dexie, (2) append the op to `outbox`, (3) trigger a flush. The flush sends the outbox in order in batches and removes ops whose result is `applied`, `duplicate` or `rejected` (rejections roll the local row back by re-fetching it via sync and show a toast).
- Incoming server rows overwrite local rows **unless** an op for that row is still pending in the outbox. In that case reapply the pending ops on top, so optimistic state isn't flickered away.
- The UI subscribes to Dexie with `liveQuery`, so reads never touch the network.
- If the session expires (401) while there are pending ops, keep the outbox, show "Bitte erneut anmelden", and flush after login.

---

## 5. Auth details

- `GET /api/auth/login` → redirect to Authentik (state, nonce, PKCE). `GET /api/auth/callback` → validate, upsert the user by `sub`, create a session, set cookie `shoppy_session` (HttpOnly, Secure in prod, SameSite=Lax, Path=/), redirect to `/` (or to a stored `next`, e.g. an invite URL).
- `POST /api/auth/logout` → delete the session; redirect to Authentik's end-session endpoint.
- `GET /api/me` → current user and preferences; `PATCH /api/me` → locale, theme.
- CSRF: state-changing endpoints require `Content-Type: application/json` (or multipart for uploads) plus a custom header `X-Shoppy: 1`. Combined with SameSite=Lax that is sufficient.
- Env: `AUTH_MODE` (`oidc` | `dev`), `OIDC_ISSUER` (e.g. `https://auth.example.com/application/o/shoppy/`), `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `PUBLIC_URL`, `SESSION_SECRET`.
- In dev mode, log a loud warning at startup. Refuse to start if `AUTH_MODE=dev` and `PUBLIC_URL` is not localhost / `*.localhost` / `*.test`.
- `docs/authentik.md`: create an OAuth2/OpenID Provider (confidential client, redirect URI `<PUBLIC_URL>/api/auth/callback`, scopes `openid profile email`, signing key set) and an Application with slug `shoppy`.

---

## 6. UX specification

Based on the user's current app (screenshots: purple app bar, "We need" search/add field, item rows with a colored category circle, "recently ticked off" section with ⊕ buttons, bottom sheet editor), minus offers, recipes and ads.

**List screen** (`/lists/[id]`)
- App bar: menu (list switcher drawer), list name, share button (person+), overflow (rename, history, settings).
- **Quick-add field** pinned at the top ("Wir brauchen…" / "We need…"). It is also a search over the list.
  - Typing shows suggestions from this list's items (open and checked) matched on `name_norm` (prefix first, then contains), plus the user's other lists via `name_category_memory`.
  - Enter or tapping a suggestion: an existing checked item is re-added (`item.readd`); an existing open item is highlighted (with the quantity editable); otherwise a new item is created with an auto-guessed category. The field stays focused for rapid entry.
  - Lightweight parser (pure function, unit-tested): `2 Milch`, `2x Milch`, `Milch 2`, `500g Hack`, `Hack 500 g`, `1,5 l Milch` → quantity + name; optional `@rewe` / `@dm` suffix sets the store. Anything unparseable is the name.
- **Open items**, grouped by category (category order is configurable per list) or optionally by store. Each row: category circle (or item photo thumbnail), name, a secondary line with quantity · brand · store badge · note, and a "Nur diesmal" marker when an override is active, then a large checkbox. Tapping the checkbox checks the item (with a 5 s "Rückgängig" snackbar). Tapping the row opens the item sheet.
- **Store filter chips** below the input ("Alle", REWE, dm, …) to show only items for the store you're in.
- **"Zuletzt abgehakt"** section: checked items, newest first, each with a ⊕ re-add button. Shows "abgehakt von Anna · vor 2 Std.". Collapsible. Paged (show 30, "mehr anzeigen").
- Attribution: open items show the adder's avatar initial (small, subtle); the full "hinzugefügt von Ben, abgehakt von Anna" appears in the sheet and in history.
- Offline indicator in the app bar (cloud-off icon plus a pending-ops count) when offline or when the outbox is non-empty.

**Item sheet** (bottom sheet on mobile, side panel/dialog on desktop)
- Name, Menge (quantity), Marke (brand), Geschäft (store picker with badges), Notiz, delete button.
- A **"Nur dieses Mal" toggle**: while on, edits to quantity/brand/store/note write to `override` and the saved values appear greyed as placeholders. A "Zurücksetzen" button clears the override.
- Category grid of colored circles (like the screenshot) with the selected one ringed, plus a "+" to create a custom category (name, icon picker, color).
- Photos: "Kamera" (`<input type="file" accept="image/*" capture="environment">`) and "Galerie", thumbnails with delete, tap for full size.
- Meta: erstellt von / hinzugefügt von / abgehakt von, with timestamps.

**Other screens**
- Lists overview/drawer: all lists with open-item counts, "Neue Liste".
- Share dialog: member list with roles, "Person hinzufügen" (search known users), "Einladungslink erstellen" (copy/share via the Web Share API), revoke.
- `/invite/[token]`: shows the list name and inviter, "Beitreten" (redirects to login first if needed).
- History (`/lists/[id]/history`): event feed grouped by day ("Anna hat Milch abgehakt").
- Settings: language (de/en), theme (System/Hell/Dunkel), group by category or store, manage categories and stores (custom stores, colors), logout.

**Readability and ergonomics**
- Base font 17–18 px for item names, touch targets ≥ 48 px, WCAG AA contrast in both themes, no text in images, visible focus rings.
- Responsive: one column on phones; on wide screens a list sidebar on the left and the list centered (max ~720 px).
- Desktop keyboard shortcuts: `/` or `n` focus quick-add, `Esc` closes the sheet, ↑/↓ + Enter in suggestions.
- Dark and light themes via CSS variables, following `prefers-color-scheme` when set to "System". Accent: purple, like the current app.
- Language: browser `de*` → German, otherwise English, then the user's saved preference.

---

## 7. Phases

Each phase: create a branch `phase-N-<slug>` from `main`, implement, make the tests green locally and in CI, open a PR, merge, then continue. Keep `CLAUDE.md` commands accurate as things are added.

### Phase 0 – Scaffold, tooling, CI, Docker
- `backend/`: `uv init --package`; add fastapi, uvicorn[standard], sqlalchemy, aiosqlite, alembic, pydantic-settings, authlib, httpx, pillow, itsdangerous (as needed); dev deps: pytest, pytest-asyncio, ruff, mypy (optional). `GET /api/health`. Alembic configured with an empty initial migration.
- `frontend/`: `pnpm dlx sv create` (SvelteKit minimal, TypeScript, Vitest, Playwright, ESLint, Prettier), add tailwindcss, paraglide, `@sveltejs/adapter-static` (fallback `index.html`), `@vite-pwa/sveltekit`, dexie, `@lucide/svelte`. Vite dev server proxies `/api` (including WS) to `localhost:8000`.
- FastAPI serves the built SPA from `/` with a fallback to `index.html` for client routes. `/api/*` is never handled by the fallback.
- `Dockerfile` (node build stage → `python:3.14-slim` runtime, uv sync --frozen, non-root user, `/data` volume, `HEALTHCHECK`, single uvicorn worker, Alembic upgrade on start).
- `compose.yaml` (prod example with env placeholders and `./data:/data`) and `compose.dev.yaml` (`AUTH_MODE=dev`, port 8000).
- `Makefile`: `dev-backend`, `dev-frontend`, `test`, `lint`, `e2e`, `docker-dev`.
- `.github/workflows/ci.yml`: backend (ruff check, ruff format --check, pytest), frontend (pnpm install --frozen-lockfile, lint, svelte-check, vitest, build), e2e (build the image or run both servers, Playwright chromium), docker build.
- **Accept:** `docker compose -f compose.dev.yaml up --build` serves a hello page at http://localhost:8000 and `/api/health` returns ok; CI is green.

### Phase 1 – Data model, dev auth, ops/sync API
- Models plus the Alembic migration for §3, seed (categories, stores, dev users), and SQLite pragmas.
- Dev auth (`/api/auth/dev-login?user=anna`, `/api/auth/dev-users`), the sessions table, a `current_user` dependency, `/api/me`.
- `POST /api/ops` covering every op type in §4; `GET /api/sync`; the events table being written.
- **Tests (pytest + httpx AsyncClient, temp SQLite file per test):** idempotent replay, per-field LWW, duplicate-name create → alias, rename collision rejected, user with an existing cursor joins a list → `sync` returns the list's full state, check clears the override and logs it, readd semantics, non-member rejected, `sync since` returns tombstones and the removed list.
- **Accept:** API fully covered by tests; no UI yet.

### Phase 2 – Client data layer and live sync
- Dexie schema, repositories, outbox flush loop, catch-up sync, WS client with backoff and gap detection, alias rewriting, rejection rollback.
- Backend WS endpoint (`?since=` catch-up as the first message) plus the broadcaster (membership-filtered).
- Frontend: `src/lib/db` (Dexie schema, types), `src/lib/sync/local.ts` (optimistic reducers, replayed on top of every server payload), `src/lib/sync/engine.ts` (outbox flush, alias rewriting, rejection → full resync, WS client with backoff, 4401 handling, user-switch wipe). `/debug` is a developer page for the engine; Phase 3 builds the real UI.
- **Tests:** Vitest for the outbox/merge logic (fake-indexeddb). Pytest for the WS (two clients, user B receives user A's change; a non-member receives nothing).
- **Accept:** a debug page shows the items of a list. Changes made in one browser context appear in another within ~1 s.

### Phase 3 – Main UI: lists, quick-add, items, categories, stores
- Everything in §6 except sharing, history, photos and settings polish: list drawer, quick-add with parser and suggestions, grouped open items, check with undo, "Zuletzt abgehakt" with re-add, item sheet with the "Nur dieses Mal" override, category grid plus custom categories, store picker, monogram badges, logo override endpoint, store filter chips.
- Quick-add parser and matcher are pure TS modules with exhaustive Vitest tables (German units and decimal commas, umlaut folding: `Käse` ≙ `kaese` ≙ `kase`).
- **Playwright:** add 5 items rapidly with the keyboard only; check and undo; re-add from recently checked; override then check → back to saved values; category change persists after reload.

> **Phase 3 notes (implemented):** the store filter shows items of that store *plus items without a store* (buyable anywhere). Custom *stores* (name/colour) were deferred to Phase 8 settings; custom *categories* are created from the item sheet. The `/debug` page was removed; sync e2e tests now drive the real UI. `GET /api/auth/config` and `GET /api/store-logos[/slug]` were added (logo files come from `/data/store-logos/`).

### Phase 4 – Offline (PWA)
- Service worker precaches the shell; manifest (name "shoppy", purple theme color, maskable icons 192/512); runtime cache for `/api/images/*`.
- Offline indicator plus pending count; flush on reconnect.
- **Playwright:** `context.setOffline(true)` → add/check/edit → reload (still works from the cache and Dexie) → back online → a second context sees the changes. Two contexts both offline, both add "Milch", then reconnect → one item.

> **Phase 4 notes (implemented):** hand-written service worker instead of `@vite-pwa/sveltekit` (removed; SvelteKit 3 dropped `$service-worker`). The app icon replaces the Svelte placeholder favicon. The offline pill and pending count already existed from Phase 3. No in-app update prompt: a new worker activates immediately (`skipWaiting`) and the next load uses it.

### Phase 5 – Sharing, attribution, history
- Members endpoints (add known user, change role, remove, leave), invites (create, list, revoke, accept), user search (`/api/users?q=`) limited to users who have logged in.
- Only owners manage members and invites; editors edit items.
- Show attribution in rows, the sheet and history. History screen backed by `GET /api/lists/{id}/events?before=`.
- **Tests:** permission matrix in pytest; Playwright: Ben **already has his own list with items** (so his cursor is > 0), Anna invites via a link, Ben (second context) accepts and immediately sees all of Anna's existing items, both see live changes, "abgehakt von Ben" is visible to Anna.

> **Phase 5 notes (implemented):** member/invite/history endpoints live in `routers/sharing.py` and are REST, not ops (online-only, server-authorized). Invites default to single use and 7 days; an existing member opening a link neither consumes it nor changes their role. Owners can promote/demote members; the last owner cannot leave or be demoted (409). History events carry the item's current name (`item_name`). Attribution in rows/sheet already shipped in Phase 3.

### Phase 6 – Images
- `POST /api/items/{id}/images` (multipart), `GET /api/images/{id}` and `/thumb` (auth-checked, `Cache-Control: private, max-age=31536000, immutable`), delete.
- Offline capture: the blob is stored in `pending_uploads` and uploaded when online. The client generates the image ID, and the server accepts that ID.
- **Tests:** EXIF stripped (GPS gone), oversize rejected (413), non-image rejected, a non-member gets 404.

> **Phase 6 notes (implemented):** limit of 10 photos per item (409), 60 MP pixel cap, `image_added`/`image_removed` history events. Deleting an uploaded photo needs a connection (queued photos can be removed offline). Deleting an item leaves its photo files on disk (tombstone cleanup is a later housekeeping job). HEIC is only accepted if the browser converts it; the server reads JPEG/PNG/WebP/GIF/BMP/TIFF.

### Phase 7 – Authentik OIDC
- Authlib OIDC client, login/callback/logout, user upsert, `next` redirect (invite flow), session expiry handling in the SPA (redirect to login, keep the outbox).
- `docs/authentik.md` and `docs/deployment.md` (env vars, reverse proxy WebSocket example for Caddy/Traefik/nginx, volumes, backup = copy `/data` incl. `shoppy.db` via `sqlite3 .backup`).
- **Tests:** pytest against a mocked OIDC provider (respx or a tiny fake issuer with generated JWKS): happy path, bad state, unknown issuer. Manual check against the user's real Authentik.

> **Phase 7 notes (implemented):** Authlib's Starlette client with a signed temporary login cookie instead of server-side state; `check_oidc()` startup validation; `*_FILE` secrets; compose + `.env.example`; `docs/authentik.md`, `docs/deployment.md`; `release.yml` (tag `v*` → GHCR) was pulled forward from Phase 8. Not verified against a real Authentik yet (done at the first deployment).

### Phase 8 – i18n, theming, accessibility polish, release
- Complete the `de`/`en` messages (German is the authored source; English must have no missing keys; add a CI check), date/relative-time formatting with `Intl`.
- Theme toggle persisted to `/api/me` plus localStorage (no flash: an inline script sets the class before paint).
- Accessibility pass (axe via `@axe-core/playwright` on the main screens, no serious violations).
- `.github/workflows/release.yml`: on tag `v*`, build and push `ghcr.io/platz-halter/shoppy:<version>` and `:latest`.
- `README.md`: features, screenshots, quick start with compose.

---

## 8. Testing strategy

- **Backend:** pytest + pytest-asyncio + httpx `AsyncClient` against the app with a fresh temp SQLite DB per test (run migrations, not `create_all`, so migrations are tested too). Use fixtures to log in as `anna` / `ben` via dev auth.
- **Frontend unit:** Vitest (parser, matcher, outbox/merge with `fake-indexeddb`).
- **E2E:** Playwright (chromium) against the built app served by FastAPI with `AUTH_MODE=dev`, using two browser contexts for multi-user and sync scenarios. Runs in CI.
- **Manual/exploratory:** the user has a Brave browser connected via Claude in Chrome. Run `docker compose -f compose.dev.yaml up --build`, open http://localhost:8000, use dev login. Check mobile layout by resizing the window to ~400 px wide. Use this after each UI phase for a visual check (light and dark mode, German and English) and include screenshots in the PR description when useful.

---

## Workflow

- `main` is always deployable. One branch per phase (or per smaller feature), PR to `main`, CI must be green before merge.
- Conventional commit messages (`feat:`, `fix:`, `test:`, `chore:`, `docs:`).
- Never commit `.env`, `data/`, `*.db` or uploaded images (add them to `.gitignore` in phase 0).
- Update `CLAUDE.md` when commands or architecture change.

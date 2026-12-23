# shoppy

Self-hosted shopping list for the homelab: offline-capable, live-synced between users, German and
English, light and dark, Authentik single sign-on.

- Quick add with amount/store/brand parsing, check-off, categories and store badges
- Multiple lists, sharing via user picker or invite link, history of who added/checked what
- Photos per item, "only this time" overrides, installable PWA that works offline

## Deploy

```bash
cp .env.example .env     # fill in the public URL, Authentik values, session secret
docker compose up -d
```

See [docs/deployment.md](docs/deployment.md) (reverse proxy, backups, updates) and
[docs/authentik.md](docs/authentik.md) (provider setup). Developer notes: [CLAUDE.md](CLAUDE.md),
design: [docs/PLAN.md](docs/PLAN.md).

## Develop

```bash
docker compose -f compose.dev.yaml up --build   # http://localhost:8000, fake dev users
```

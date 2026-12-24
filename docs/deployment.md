# Deployment

shoppy is one container (API + static frontend + SQLite). It needs **HTTPS** in front of it: login
cookies, the service worker (offline mode), PWA install and camera capture all require a secure
context.

## 1. Configure

```bash
git clone https://github.com/platz-halter/shoppy.git && cd shoppy   # or just copy compose.yaml + .env.example
cp .env.example .env
openssl rand -hex 32            # paste as SHOPPY_SESSION_SECRET
$EDITOR .env                    # public URL, Authentik values (see docs/authentik.md)
docker compose config -q        # fails with a clear message if anything is missing
docker compose up -d
docker compose logs -f shoppy
```

`.env` is read automatically by docker compose and is gitignored. All settings:

| Variable | Meaning |
| --- | --- |
| `SHOPPY_PUBLIC_URL` | The HTTPS address users open. Used for the OIDC redirect URI and cookie flags. |
| `SHOPPY_OIDC_ISSUER`, `SHOPPY_OIDC_CLIENT_ID`, `SHOPPY_OIDC_CLIENT_SECRET` | From Authentik. |
| `SHOPPY_SESSION_SECRET` | Random, at least 32 characters. Signs the temporary login cookie. |
| `SHOPPY_SESSION_DAYS` | Session lifetime, rolling (default 60). |
| `SHOPPY_VERSION` | Image tag (default `latest`; pin it to update deliberately). |
| `SHOPPY_PORT`, `SHOPPY_BIND` | Host port / interface. Use `SHOPPY_BIND=127.0.0.1` if the proxy runs on the same host. |
| `SHOPPY_DATA_DIR` | Inside the container, `/data`. Do not change. |

**Secrets as files.** Instead of putting secrets into `.env` you can use Docker secrets:
`SHOPPY_OIDC_CLIENT_SECRET_FILE` and `SHOPPY_SESSION_SECRET_FILE` point to files whose contents are
the secret (see the commented block in `compose.yaml`). A `_FILE` value wins over the plain variable.

The app refuses to start (and says why) if a required value is missing, still `change-me`, or the
session secret is shorter than 32 characters. It also refuses `SHOPPY_AUTH_MODE=dev` for any
non-local URL.

### Sharing a host with other compose stacks

On a host that already runs other stacks (e.g. the household system), use `compose.deploy.yaml`
instead of `compose.yaml`: it is project-isolated (`name: shoppy`, own network and volume), uses the
pre-built image only, caps memory, and publishes port 8000. Keep shoppy in its own folder with its
own `.env`; docker compose reads the `.env` of the folder it runs in.

```bash
mkdir ~/shoppy && cd ~/shoppy
# copy compose.deploy.yaml and .env.example here (or git clone and cd into it)
cp .env.example .env && $EDITOR .env      # set SHOPPY_BIND to the LXC's LAN IP
docker compose -f compose.deploy.yaml up -d
```

With Caddy in another LXC: `shoppy.example.com { reverse_proxy <lxc-ip>:8000 }`.

## 2. Image source

- **Release image:** pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml` and publishes
  `ghcr.io/platz-halter/shoppy:X.Y.Z` and `:latest`. The repository is private, so the package is
  private too: `docker login ghcr.io` with a personal access token that has `read:packages`, or make the package public in the GitHub package settings.
- **Build locally:** `docker compose up -d --build` builds from the checkout, no registry needed.

## 3. Reverse proxy (WebSockets are required)

Live sync uses a WebSocket on `/api/ws`. The proxy must forward upgrades and keep idle connections
open. Photos can be up to 10 MB.

**Caddy**
```
shoppy.example.com {
    reverse_proxy shoppy:8000
}
```
(Caddy forwards WebSockets automatically. `shoppy:8000` works when both containers share a Docker
network; otherwise use `127.0.0.1:8000`.)

**Traefik** (labels on the shoppy service; WebSockets work out of the box)
```yaml
labels:
  - traefik.enable=true
  - traefik.http.routers.shoppy.rule=Host(`shoppy.example.com`)
  - traefik.http.routers.shoppy.entrypoints=websecure
  - traefik.http.routers.shoppy.tls.certresolver=letsencrypt
  - traefik.http.services.shoppy.loadbalancer.server.port=8000
```
If the proxy shares a Docker network with shoppy you can drop the `ports:` section.

**nginx**
```nginx
server {
    server_name shoppy.example.com;
    # listen 443 ssl; ssl_certificate ...;
    client_max_body_size 12m;
    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;
    }
}
```
Nginx Proxy Manager: enable "Websockets Support" on the proxy host.

The container trusts `X-Forwarded-*` headers from any address, so **do not publish port 8000 to
the internet**; only the proxy should reach it (`SHOPPY_BIND=127.0.0.1` or a private Docker network).

## 4. Data and backups

Everything lives in the `shoppy-data` volume (mounted at `/data`):

- `shoppy.db` (+ `-wal`/`-shm`): all lists, items, users, sessions
- `images/`: uploaded photos
- `store-logos/` (optional): your own store logo files. Real brand logos are not shipped; put files
  such as `rewe.svg` here to replace the monogram badges.

Consistent database backup while running (uses SQLite's online backup, no extra tools needed):

```bash
docker compose exec shoppy python -c "
import sqlite3
src = sqlite3.connect('/data/shoppy.db'); dst = sqlite3.connect('/data/backup.db')
src.backup(dst); dst.close(); src.close()"
docker compose cp shoppy:/data/backup.db ./backup-$(date +%F).db
docker compose cp shoppy:/data/images ./images-backup
```

Restore: stop the stack, put `shoppy.db` back into the volume (delete stale `-wal`/`-shm` files),
start again. To use a bind mount instead of the named volume, create the folder and make it
writable for the container user: `mkdir data && sudo chown 10001 data`.

## 5. Updating

```bash
docker compose pull && docker compose up -d      # or: git pull && docker compose up -d --build
```
Database migrations run automatically at start. Open clients pick up the new frontend on the next
reload (service worker). Roll back by pinning `SHOPPY_VERSION` to the previous tag. Back up first
when a release contains a migration.

## 6. After the first start

1. Open `SHOPPY_PUBLIC_URL`, sign in with Authentik.
2. Everybody signs in once so they show up in the share picker.
3. On the phone: browser menu → "Add to home screen" / "Install app".
4. Test offline: enable airplane mode, add an item, switch the network back on, and check it syncs.

# syntax=docker/dockerfile:1

# ---- Stage 1: build the SvelteKit SPA ----
FROM node:lts-slim AS frontend
RUN npm install -g pnpm@12.28.0
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build

# ---- Stage 2: Python runtime serving API + static files ----
FROM python:3.14-slim AS runtime
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
RUN uv sync --frozen --no-dev
COPY --from=frontend /app/frontend/build /app/static

ENV PATH="/app/.venv/bin:$PATH" \
    SHOPPY_STATIC_DIR=/app/static \
    SHOPPY_DATA_DIR=/data \
    PYTHONUNBUFFERED=1
RUN useradd --system --uid 10001 shoppy && mkdir /data && chown shoppy /data
USER shoppy
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request as u; u.urlopen('http://localhost:8000/api/health', timeout=3)"
# Exactly ONE worker: the WebSocket broadcaster is in-process (see docs/PLAN.md).
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn shoppy.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips='*'"]

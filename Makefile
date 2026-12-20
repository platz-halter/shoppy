.PHONY: dev-backend dev-frontend test lint e2e docker-dev

dev-backend:
	cd backend && SHOPPY_AUTH_MODE=dev SHOPPY_DATA_DIR=../data uv run uvicorn shoppy.main:app --reload

dev-frontend:
	cd frontend && pnpm dev

test:
	cd backend && uv run pytest
	cd frontend && pnpm test:unit --run

lint:
	cd backend && uv run ruff check . && uv run ruff format --check .
	cd frontend && pnpm check && pnpm lint

e2e:
	cd frontend && pnpm build && pnpm exec playwright test

docker-dev:
	docker compose -f compose.dev.yaml up --build

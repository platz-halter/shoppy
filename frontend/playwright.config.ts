import { defineConfig } from '@playwright/test';

// E2E runs against the real stack: FastAPI serving the built SPA (run `pnpm build` first).
export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: '**/*.e2e.ts',
	use: { baseURL: 'http://localhost:8000' },
	webServer: {
		command: 'uv run uvicorn shoppy.main:app --port 8000',
		cwd: '../backend',
		env: {
			SHOPPY_AUTH_MODE: 'dev',
			SHOPPY_STATIC_DIR: '../frontend/build',
			// fresh database for every run
			SHOPPY_DATA_DIR: `/tmp/shoppy-e2e-${Date.now()}`
		},
		url: 'http://localhost:8000/api/health',
		reuseExistingServer: !process.env.CI
	}
});

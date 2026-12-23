/// <reference lib="webworker" />
/// <reference types="@sveltejs/kit" />
import { immutable, assets } from '$app/manifest';
import { version } from '$app/env';

/**
 * Offline shell. Precaches the built app and serves it for every navigation, so the SPA boots
 * without network and reads its data from IndexedDB. /api is never cached here, except images
 * (immutable per id; Phase 6).
 */
const sw = self as unknown as ServiceWorkerGlobalScope;
const SHELL = `shell-${version}`;
const IMAGES = 'images-v1';
const PRECACHE = [...immutable, ...assets].map((a) => `/${a.path}`).concat('/index.html');

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(SHELL)
			.then((c) => c.addAll(PRECACHE))
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => k !== SHELL && k !== IMAGES).map((k) => caches.delete(k)))
			)
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== sw.location.origin) return;

	if (url.pathname.startsWith('/api/images/')) {
		event.respondWith(cacheFirst(req, IMAGES));
		return;
	}
	if (url.pathname.startsWith('/api/')) return; // network only; the sync engine handles failures

	if (req.mode === 'navigate') {
		event.respondWith(caches.match('/index.html').then((r) => r ?? fetch(req)));
		return;
	}
	event.respondWith(caches.match(req).then((r) => r ?? fetch(req)));
});

async function cacheFirst(req: Request, name: string): Promise<Response> {
	const cache = await caches.open(name);
	const hit = await cache.match(req);
	if (hit) return hit;
	const res = await fetch(req);
	if (res.ok) await cache.put(req, res.clone());
	return res;
}

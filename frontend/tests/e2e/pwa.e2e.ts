import { expect, test } from '@playwright/test';
import { add, checkedItem, createList, device, openItem, openList, unique } from './helpers';

/** Wait until the service worker has installed and controls the page. */
async function controlled(page: import('@playwright/test').Page) {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.reload(); // from now on the worker controls the page
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('the app reloads and works offline, then syncs after reconnecting', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('PWA');
	await createList(a.page, list);
	await add(a.page, 'Brot');
	await expect(openItem(a.page, 'Brot')).toBeVisible(); // committed locally before we reload
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0); // and delivered
	await controlled(a.page);
	await expect(openItem(a.page, 'Brot')).toBeVisible();

	await a.context.setOffline(true);
	await a.page.reload();
	await expect(a.page.getByTestId('list-title')).toHaveText(list); // shell from cache, data from Dexie
	await expect(openItem(a.page, 'Brot')).toBeVisible();
	await expect(a.page.getByTestId('status-pill')).toContainText('Offline');

	await add(a.page, 'Käse');
	await expect(openItem(a.page, 'Käse')).toBeVisible();
	await openItem(a.page, 'Brot').getByTestId('check').click();
	await expect(checkedItem(a.page, 'Brot')).toBeVisible();
	await a.page.reload(); // changes survive a reload while offline
	await expect(checkedItem(a.page, 'Brot')).toBeVisible();
	await expect(openItem(a.page, 'Käse')).toBeVisible();
	await expect(a.page.getByTestId('status-pill')).toContainText('Änderungen warten');

	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 10000 });
	await openList(b.page, list);
	await expect(openItem(b.page, 'Käse')).toBeVisible({ timeout: 5000 });
	await expect(openItem(b.page, 'Brot')).toHaveCount(0);

	await a.context.close();
	await b.context.close();
});

test('manifest and icons are served for installation', async ({ request }) => {
	const res = await request.get('/manifest.webmanifest');
	expect(res.ok()).toBe(true);
	const manifest = (await res.json()) as { display: string; icons: { src: string }[] };
	expect(manifest.display).toBe('standalone');
	for (const icon of manifest.icons) {
		expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
	}
	expect((await request.get('/service-worker.js')).headers()['cache-control']).toBe('no-cache');
});

test('a server that never answers does not freeze the app, and it catches up afterwards', async ({
	browser
}) => {
	const a = await device(browser);
	const list = unique('Hang');
	await createList(a.page, list);
	await add(a.page, 'Brot');
	await expect(openItem(a.page, 'Brot')).toBeVisible(); // committed locally before we reload
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0); // and delivered

	// requests reach a server (or proxy) that accepts them and never replies: not "offline"
	let hanging = true;
	await a.context.route('**/api/**', (route) => {
		if (!hanging) return route.continue();
		// swallowed: this request never gets an answer, even after the network recovers
	});
	await a.page.reload();
	await expect(openItem(a.page, 'Brot')).toBeVisible({ timeout: 10_000 }); // not stuck on "Lädt…"
	await add(a.page, 'Käse');
	await expect(openItem(a.page, 'Käse')).toBeVisible();

	hanging = false; // new requests get through; the swallowed ones stay stuck
	// the hanging send times out and is retried: nothing waits for a reload
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 45_000 });
	const b = await device(browser);
	await openList(b.page, list);
	await expect(openItem(b.page, 'Käse')).toBeVisible();
	await a.context.close();
	await b.context.close();
});

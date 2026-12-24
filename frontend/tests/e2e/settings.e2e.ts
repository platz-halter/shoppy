import { expect, test, type Browser, type Page } from '@playwright/test';
import { add, createList, device, openItem, unique } from './helpers';

/** A browser that reports English as its language (the rest of the suite forces de-DE). */
async function englishBrowser(browser: Browser) {
	const context = await browser.newContext({ locale: 'en-US' });
	const page = await context.newPage();
	await page.goto('/api/auth/dev-login?user=anna&next=/settings');
	return { context, page };
}

/** Put anna's saved preferences back: all tests share this user. */
async function resetPrefs(page: Page) {
	await page.goto('/settings');
	await page.getByTestId('theme-system').click();
	await page.getByTestId('lang-de').click();
	await expect(page.getByTestId('settings-title')).toHaveText('Einstellungen');
}

test('an English browser still gets German until the user chooses otherwise', async ({
	browser
}) => {
	const { context, page } = await englishBrowser(browser);
	await expect(page.getByTestId('settings-title')).toHaveText('Einstellungen');
	await expect(page.locator('html')).toHaveAttribute('lang', 'de');
	await context.close();
});

test('a stored browser-language guess from an older version is ignored', async ({ browser }) => {
	const context = await browser.newContext({ locale: 'en-US' });
	// What a phone that opened an earlier version has: English stored, but never chosen.
	await context.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'));
	const page = await context.newPage();
	await page.goto('/api/auth/dev-login?user=anna&next=/settings');
	await expect(page.getByTestId('settings-title')).toHaveText('Einstellungen');
	await context.close();
});

test('language choice survives a reload and follows the user to a new device', async ({
	browser
}) => {
	const a = await device(browser);
	try {
		await a.page.goto('/settings');
		await a.page.getByTestId('lang-en').click();
		await expect(a.page.getByTestId('settings-title')).toHaveText('Settings');
		await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
		await a.page.reload();
		await expect(a.page.getByTestId('settings-title')).toHaveText('Settings');

		// A second device without any local choice picks up the saved language once.
		const b = await device(browser);
		await b.page.goto('/settings');
		await expect(b.page.getByTestId('settings-title')).toHaveText('Settings');
		await expect(b.page.getByTestId('lang-en')).toHaveAttribute('aria-checked', 'true');
		await b.context.close();
	} finally {
		await resetPrefs(a.page);
		await a.context.close();
	}
});

test('dark theme is applied before the app loads and persists', async ({ browser }) => {
	const a = await device(browser);
	try {
		await a.page.goto('/settings');
		await a.page.getByTestId('theme-dark').click();
		await expect(a.page.locator('html')).toHaveAttribute('data-theme', 'dark');

		// Without any app code the inline script alone must set the theme (no flash).
		await a.page.route('**/_app/**', (r) => r.abort());
		await a.page.goto('/settings', { waitUntil: 'domcontentloaded' });
		await expect(a.page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await a.page.unroute('**/_app/**');

		await a.page.reload();
		await a.page.getByTestId('theme-light').click();
		await expect(a.page.locator('html')).toHaveAttribute('data-theme', 'light');
		await a.page.getByTestId('theme-system').click();
		await expect(a.page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
	} finally {
		await resetPrefs(a.page);
		await a.context.close();
	}
});

test('settings are reachable from the navigation and show account and version', async ({
	browser
}) => {
	const a = await device(browser);
	await createList(a.page, unique('Einstellungen'));
	await a.page.getByTestId('nav-settings').click();
	await expect(a.page.getByTestId('settings-title')).toHaveText('Einstellungen');
	await expect(a.page.getByTestId('account-name')).toHaveText('Anna');
	await expect(a.page.getByTestId('settings-version')).toContainText('Version');
	await a.page.getByTestId('settings-back').click();
	await expect(a.page.getByTestId('list-title')).toBeVisible();
	await a.context.close();
});

test('signing out ends the session and wipes local data', async ({ browser }) => {
	const a = await device(browser);
	await createList(a.page, unique('Abmelden'));
	await add(a.page, 'Brot');
	await expect(openItem(a.page, 'Brot')).toBeVisible();
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0); // delivered

	await a.page.getByTestId('nav-settings').click();
	await a.page.getByTestId('settings-logout').click(); // nothing unsent: no confirmation
	await expect(a.page.getByTestId('login-anna')).toBeVisible();

	// The session is gone on the server...
	expect((await a.page.request.get('/api/me')).status()).toBe(401);
	// ...and nothing is left in IndexedDB.
	const leftovers = await a.page.evaluate(
		() =>
			new Promise<number>((resolve) => {
				const open = indexedDB.open('shoppy');
				open.onsuccess = () => {
					const idb = open.result;
					const tx = idb.transaction(['lists', 'items'], 'readonly');
					let n = 0;
					for (const s of ['lists', 'items']) {
						const c = tx.objectStore(s).count();
						c.onsuccess = () => (n += c.result);
					}
					tx.oncomplete = () => {
						idb.close();
						resolve(n);
					};
				};
				open.onerror = () => resolve(-1);
			})
	);
	expect(leftovers).toBe(0);
	await a.context.close();
});

test('signing out with unsent changes asks first', async ({ browser }) => {
	const a = await device(browser);
	await createList(a.page, unique('Offen'));
	await a.context.setOffline(true);
	await add(a.page, 'Butter');
	await expect(openItem(a.page, 'Butter')).toBeVisible();

	await a.page.getByTestId('nav-settings').click(); // client-side navigation works offline
	await a.page.getByTestId('settings-logout').click();
	await expect(a.page.getByTestId('logout-confirm')).toContainText('1');
	await expect(a.page.getByTestId('login-anna')).toHaveCount(0); // still signed in
	await a.context.close();
});

test('the browser bar uses the app surface colour, not the brand purple', async ({ browser }) => {
	const context = await browser.newContext({ locale: 'de-DE', colorScheme: 'dark' });
	const page = await context.newPage();
	await page.goto('/api/auth/dev-login?user=anna&next=/settings');
	const bar = page.locator('meta[name="theme-color"]');
	await expect(bar).toHaveAttribute('content', '#1d1a24'); // system = dark
	await expect(page.getByTestId('settings-title')).toBeVisible(); // the app is up and listening
	await page.emulateMedia({ colorScheme: 'light' }); // the OS switches: the bar follows
	await expect(bar).toHaveAttribute('content', '#ffffff');
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.getByTestId('theme-light').click(); // an explicit choice beats the OS
	await expect(bar).toHaveAttribute('content', '#ffffff');
	await page.reload();
	await expect(bar).toHaveAttribute('content', '#ffffff'); // set before the app loads

	const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as Record<
		string,
		string
	>;
	// The manifest colour is static and also paints the Android navigation bar: black in any theme.
	expect(manifest.theme_color).toBe('#000000');
	await resetPrefs(page);
	await context.close();
});

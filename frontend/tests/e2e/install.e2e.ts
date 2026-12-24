import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { add, createList, openItem, unique } from './helpers';

const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
	'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0';

/** A signed-in device with its own user agent and a list that has one item. */
async function deviceWith(
	browser: Browser,
	opts: { userAgent?: string; init?: () => void } = {}
): Promise<{ context: BrowserContext; page: Page }> {
	const context = await browser.newContext({
		locale: 'de-DE',
		userAgent: opts.userAgent
	});
	if (opts.init) await context.addInitScript(opts.init);
	const page = await context.newPage();
	await page.goto('/api/auth/dev-login?user=anna&next=/');
	await expect(page.getByTestId('firstlist').or(page.getByTestId('list-title'))).toBeVisible();
	await createList(page, unique('Installieren'));
	await add(page, 'Brot');
	await expect(openItem(page, 'Brot')).toBeVisible();
	return { context, page };
}

/** Chromium only fires beforeinstallprompt for a real installable page, so we fake the event. */
const fireInstallPrompt = (page: Page, outcome: 'accepted' | 'dismissed' = 'accepted') =>
	page.evaluate((o) => {
		const w = window as unknown as Record<string, unknown>;
		w.__prompted = 0;
		const e = new Event('beforeinstallprompt', { cancelable: true });
		Object.assign(e, {
			prompt: () => {
				(w.__prompted as number)++;
				return Promise.resolve();
			},
			userChoice: Promise.resolve({ outcome: o })
		});
		window.dispatchEvent(e);
	}, outcome);

test('Chromium: banner offers the native prompt and disappears after installing', async ({
	browser
}) => {
	const { context, page } = await deviceWith(browser);
	await expect(page.getByTestId('install-banner')).toHaveCount(0); // nothing to install yet
	await fireInstallPrompt(page);
	await expect(page.getByTestId('install-banner')).toBeVisible();
	await page.getByTestId('install-button').click();
	await expect.poll(() => page.evaluate(() => (window as never)['__prompted'])).toBe(1);
	await expect(page.getByTestId('install-banner')).toHaveCount(0); // the event is used up
	await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await context.close();
});

test('declining the native dialog hides the banner for a while', async ({ browser }) => {
	const { context, page } = await deviceWith(browser);
	await fireInstallPrompt(page, 'dismissed');
	await page.getByTestId('install-button').click();
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await page.reload();
	await fireInstallPrompt(page);
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await context.close();
});

test('iOS: banner shows the manual steps', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, { userAgent: IPHONE });
	await expect(page.getByTestId('install-banner')).toBeVisible();
	await page.getByTestId('install-howto').click();
	const sheet = page.getByTestId('install-ios-sheet');
	await expect(sheet).toContainText('Zum Home-Bildschirm');
	await expect(sheet).toContainText('Safari');
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(page.getByTestId('list-title')).toBeVisible(); // Esc closed only the sheet
	await context.close();
});

test('dismissing the banner keeps it away across reloads', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, { userAgent: IPHONE });
	await page.getByTestId('install-dismiss').click();
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await page.reload();
	await expect(page.getByTestId('list-title')).toBeVisible();
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await context.close();
});

test('the installed app never shows the banner', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, {
		userAgent: IPHONE,
		init: () => Object.defineProperty(navigator, 'standalone', { value: true })
	});
	await page.reload();
	await expect(page.getByTestId('list-title')).toBeVisible();
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await page.goto('/settings');
	await expect(page.getByTestId('settings-title')).toBeVisible();
	await expect(page.getByTestId('settings-install')).toHaveCount(0);
	await context.close();
});

test('settings keep an install entry after the banner was dismissed', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, { userAgent: IPHONE });
	await page.getByTestId('install-dismiss').click();
	await page.getByTestId('nav-settings').click();
	await page.getByTestId('settings-install-button').click();
	await expect(page.getByTestId('install-ios-sheet')).toBeVisible();
	await context.close();
});

test('Android Firefox, which has no native prompt, gets the manual steps', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, { userAgent: ANDROID_FIREFOX });
	await page.getByTestId('install-howto').click();
	await expect(page.getByTestId('install-android-sheet')).toContainText('Startbildschirm');
	await context.close();
});

test('Android Chrome that never gets the install event falls back to manual steps', async ({
	browser
}) => {
	const { context, page } = await deviceWith(browser, { userAgent: ANDROID_CHROME });
	// the settings entry is there right away
	await page.getByTestId('nav-settings').click();
	await expect(page.getByTestId('settings-install')).toBeVisible();
	await page.getByTestId('settings-back').click();
	// the banner follows once the wait for the browser's event has run out
	await expect(page.getByTestId('install-howto')).toBeVisible({ timeout: 10_000 });
	await page.getByTestId('install-howto').click();
	await expect(page.getByTestId('install-android-sheet')).toContainText('Startbildschirm');
	await context.close();
});

test('on Android the native prompt wins when the event does arrive', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, { userAgent: ANDROID_CHROME });
	await fireInstallPrompt(page);
	await expect(page.getByTestId('install-button')).toBeVisible();
	await page.waitForTimeout(4500); // past the fallback wait: still the native button
	await expect(page.getByTestId('install-button')).toBeVisible();
	await expect(page.getByTestId('install-howto')).toHaveCount(0);
	await context.close();
});

test('a desktop browser without an install prompt sees nothing', async ({ browser }) => {
	const { context, page } = await deviceWith(browser);
	await expect(page.getByTestId('install-banner')).toHaveCount(0);
	await page.getByTestId('nav-settings').click();
	await expect(page.getByTestId('settings-title')).toBeVisible();
	await expect(page.getByTestId('settings-install')).toHaveCount(0);
	await context.close();
});

test('an install prompt that fired before the app loaded is not lost', async ({ browser }) => {
	const { context, page } = await deviceWith(browser, {
		// What app.html's early listener leaves behind when the event beats the app.
		init: () =>
			Object.assign(window, {
				__shoppyInstall: Object.assign(new Event('beforeinstallprompt'), {
					prompt: () => Promise.resolve(),
					userChoice: Promise.resolve({ outcome: 'accepted' })
				})
			})
	});
	await expect(page.getByTestId('install-button')).toBeVisible();
	await context.close();
});

test('the page captures the event itself, even when the app bundle never loads', async ({
	browser
}) => {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.route('**/_app/**', (r) => r.abort());
	await page.goto('/', { waitUntil: 'domcontentloaded' });
	const captured = await page.evaluate(() => {
		const e = new Event('beforeinstallprompt', { cancelable: true });
		window.dispatchEvent(e);
		return {
			stored: !!(window as unknown as Record<string, unknown>).__shoppyInstall,
			prevented: e.defaultPrevented
		};
	});
	expect(captured).toEqual({ stored: true, prevented: true });
	await context.close();
});

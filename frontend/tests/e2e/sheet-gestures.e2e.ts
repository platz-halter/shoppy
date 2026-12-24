import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { add, createList, openItem, openSheet as open, unique } from './helpers';

// 8x8 PNG, same as the photo tests
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGM8ISfHgA0wYRUdtBIA0MoBFD5jqJkAAAAASUVORK5CYII=',
	'base64'
);

/**
 * A touch device that has some history behind the list page: list, settings, list again. Whatever
 * closes the sheet must remove its own history entry, so Back then lands on /settings.
 */
async function setup(browser: Browser, viewport = { width: 390, height: 780 }) {
	const context = await browser.newContext({ locale: 'de-DE', hasTouch: true });
	const page = await context.newPage();
	await page.goto('/api/auth/dev-login?user=anna&next=/');
	await expect(page.getByTestId('firstlist').or(page.getByTestId('list-title'))).toBeVisible();
	const list = unique('Sheet');
	await createList(page, list);
	await add(page, 'Brot');
	await expect(openItem(page, 'Brot')).toBeVisible();
	await page.getByTestId('nav-settings').click();
	await expect(page.getByTestId('settings-title')).toBeVisible();
	await page.getByTestId('list-link').filter({ hasText: list }).first().click();
	await expect(page.getByTestId('list-title')).toHaveText(list);
	await page.setViewportSize(viewport);
	const cdp = await context.newCDPSession(page);
	return { context, page, cdp, list };
}

/** A real touch drag (CDP generates genuine touch events, like a finger). */
async function drag(cdp: CDPSession, from: { x: number; y: number }, dy: number, steps = 10) {
	const at = (y: number) => [{ x: from.x, y }];
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from.y) });
	for (let i = 1; i <= steps; i++) {
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchMove',
			touchPoints: at(from.y + (dy * i) / steps)
		});
	}
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const sheet = (page: Page) => page.getByTestId('item-sheet');

/** Open the sheet and wait for its slide-in to end: touch positions are measured afterwards. */
async function openSheet(page: Page, name: string) {
	await open(page, name);
	await sheet(page).evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
}
async function center(page: Page, testid: string) {
	const b = (await page.getByTestId(testid).boundingBox())!;
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
const backToSettings = async (page: Page) => {
	await page.goBack();
	await expect(page.getByTestId('settings-title')).toBeVisible();
};

test('dragging the handle down closes the sheet and uses up its history entry', async ({
	browser
}) => {
	const { context, page, cdp } = await setup(browser);
	await openSheet(page, 'Brot');
	await drag(cdp, await center(page, 'sheet-handle'), 220);
	await expect(sheet(page)).toHaveCount(0);
	await expect(page.getByTestId('list-title')).toBeVisible();
	await backToSettings(page);
	await context.close();
});

test('a short drag snaps back and a flick closes', async ({ browser }) => {
	const { context, page, cdp } = await setup(browser);
	await openSheet(page, 'Brot');
	await drag(cdp, await center(page, 'sheet-handle'), 40);
	await expect(sheet(page)).toBeVisible();
	await expect.poll(() => sheet(page).evaluate((e) => getComputedStyle(e).transform)).toBe('none');

	// fast and short: a flick, not a long pull
	const from = await center(page, 'sheet-handle');
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
	for (let i = 1; i <= 3; i++)
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchMove',
			touchPoints: [{ x: from.x, y: from.y + i * 18 }]
		});
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect(sheet(page)).toHaveCount(0);
	await context.close();
});

test('dragging down from the top of the content closes it too', async ({ browser }) => {
	const { context, page, cdp } = await setup(browser);
	await openSheet(page, 'Brot');
	const box = (await sheet(page).boundingBox())!;
	// the sheet's own padding: not an input or button
	await drag(cdp, { x: box.x + 6, y: box.y + 90 }, 220);
	await expect(sheet(page)).toHaveCount(0);
	await context.close();
});

test('a scrolled sheet scrolls instead of closing', async ({ browser }) => {
	const { context, page, cdp } = await setup(browser, { width: 390, height: 520 });
	await openSheet(page, 'Brot');
	const scrollable = await sheet(page).evaluate((e) => e.scrollHeight - e.clientHeight);
	expect(scrollable).toBeGreaterThan(100); // otherwise this test proves nothing
	await sheet(page).evaluate((e) => (e.scrollTop = 120));
	const box = (await sheet(page).boundingBox())!;
	await drag(cdp, { x: box.x + 6, y: box.y + 100 }, 180);
	await expect(sheet(page)).toBeVisible();
	expect(await sheet(page).evaluate((e) => e.scrollTop)).toBeLessThan(120); // it scrolled back up
	await context.close();
});

test('Back closes the sheet and stays on the list; Back again leaves it', async ({ browser }) => {
	const { context, page } = await setup(browser);
	await openSheet(page, 'Brot');
	await page.goBack();
	await expect(sheet(page)).toHaveCount(0);
	await expect(page).toHaveURL(/\/lists\//);
	await expect(page.getByTestId('list-title')).toBeVisible();
	await backToSettings(page);
	await context.close();
});

for (const how of ['Escape', 'backdrop'] as const) {
	test(`closing with ${how} leaves no extra history entry`, async ({ browser }) => {
		const { context, page } = await setup(browser, { width: 1280, height: 720 });
		await openSheet(page, 'Brot');
		if (how === 'Escape') await page.keyboard.press('Escape');
		else await page.mouse.click(8, 8);
		await expect(sheet(page)).toHaveCount(0);
		await backToSettings(page);
		await context.close();
	});
}

test('closing twice quickly does not leave the page', async ({ browser }) => {
	const { context, page } = await setup(browser, { width: 1280, height: 720 });
	await openSheet(page, 'Brot');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(sheet(page)).toHaveCount(0);
	await expect(page.getByTestId('list-title')).toBeVisible();
	await context.close();
});

test('Back closes the share dialog', async ({ browser }) => {
	const { context, page } = await setup(browser);
	await page.getByTestId('share-open').click();
	await expect(page.getByTestId('share-dialog')).toBeVisible();
	await page.goBack();
	await expect(page.getByTestId('share-dialog')).toHaveCount(0);
	await expect(page.getByTestId('list-title')).toBeVisible();
	await context.close();
});

test('Back closes the photo viewer first, then the sheet', async ({ browser }) => {
	const { context, page } = await setup(browser);
	await openSheet(page, 'Brot');
	await page
		.getByTestId('photo-gallery')
		.setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: PNG });
	await expect(page.getByTestId('photo')).toHaveCount(1);
	await page.getByTestId('photo').locator('button').first().click();
	await expect(page.getByTestId('photo-full')).toBeVisible();
	await page.goBack();
	await expect(page.getByTestId('photo-full')).toHaveCount(0);
	await expect(sheet(page)).toBeVisible();
	await page.goBack();
	await expect(sheet(page)).toHaveCount(0);
	await context.close();
});

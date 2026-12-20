import { expect, test, type Browser, type Page } from '@playwright/test';

/** A "device": its own browser context (own cookies, own IndexedDB) signed in as a dev user. */
async function device(browser: Browser, user = 'anna') {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto(`/api/auth/dev-login?user=${user}&next=/debug`);
	await expect(page.getByTestId('status')).toContainText(`me=${user}`);
	await expect(page.getByTestId('status')).toContainText('ws=connected');
	return { context, page };
}

const itemsIn = (page: Page) => page.getByTestId('item');
const row = (page: Page, name: string | RegExp) => itemsIn(page).filter({ hasText: name });
const unique = (s: string) => `${s} ${Date.now()}`;

async function addList(page: Page, name: string) {
	await page.getByTestId('new-list').fill(name);
	await page.getByTestId('new-list').press('Enter');
}
async function addItem(page: Page, name: string) {
	await page.getByTestId('new-item').fill(name);
	await page.getByTestId('new-item').press('Enter');
}
async function openList(page: Page, name: string) {
	await page.getByTestId('lists').getByRole('button', { name }).click();
}

test('a change on one device appears on another within a second or two', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Live');

	await addList(a.page, list);
	await addItem(a.page, 'Milch');
	await expect(row(a.page, 'Milch')).toBeVisible();

	await expect(b.page.getByTestId('lists').getByRole('button', { name: list })).toBeVisible({
		timeout: 3000
	});
	await openList(b.page, list);
	await expect(row(b.page, 'Milch')).toBeVisible({ timeout: 3000 });

	await row(b.page, 'Milch').getByRole('button', { name: 'check' }).click();
	await expect(row(a.page, 'Milch')).toHaveAttribute('data-status', 'checked', { timeout: 3000 });
	await expect(row(a.page, 'Milch')).toContainText('checked by Anna');

	await row(a.page, 'Milch').getByRole('button', { name: 'delete' }).click();
	await expect(row(b.page, 'Milch')).toHaveCount(0, { timeout: 3000 });

	await a.context.close();
	await b.context.close();
});

test('changes made offline are kept, shown at once, and delivered after reconnecting', async ({
	browser
}) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Offline');
	await addList(a.page, list);
	await addItem(a.page, 'Online');
	await openList(b.page, list);
	await expect(row(b.page, 'Online')).toBeVisible({ timeout: 3000 });

	await a.context.setOffline(true);
	await addItem(a.page, 'Brot');
	await addItem(a.page, 'Butter');
	await expect(row(a.page, 'Brot')).toBeVisible(); // optimistic
	await expect(a.page.getByTestId('status')).toContainText('pending=2');
	await expect(row(b.page, 'Brot')).toHaveCount(0);

	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status')).toContainText('pending=0', { timeout: 8000 });
	await expect(row(b.page, 'Brot')).toBeVisible({ timeout: 5000 });
	await expect(row(b.page, 'Butter')).toBeVisible();

	await a.context.close();
	await b.context.close();
});

test('the same product added offline on two devices ends up as one item', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Dupes');
	await addList(a.page, list);
	await addItem(a.page, 'Start');
	await openList(b.page, list);
	await expect(row(b.page, 'Start')).toBeVisible({ timeout: 3000 });

	await a.context.setOffline(true);
	await b.context.setOffline(true);
	await addItem(a.page, 'Käse');
	await addItem(b.page, 'käse');
	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status')).toContainText('pending=0', { timeout: 8000 });
	await b.context.setOffline(false);
	await expect(b.page.getByTestId('status')).toContainText('pending=0', { timeout: 8000 });

	for (const { page } of [a, b]) {
		await expect(row(page, /käse/i)).toHaveCount(1, { timeout: 5000 });
	}
	await a.context.close();
	await b.context.close();
});

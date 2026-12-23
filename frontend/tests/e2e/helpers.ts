import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export const unique = (s: string) =>
	`${s} ${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

/** A "device": its own browser context (own cookies + IndexedDB), signed in as a dev user. */
export async function device(
	browser: Browser,
	user = 'anna',
	opts: { viewport?: { width: number; height: number } } = {}
): Promise<{ context: BrowserContext; page: Page }> {
	const context = await browser.newContext({ locale: 'de-DE', ...opts });
	const page = await context.newPage();
	await page.goto(`/api/auth/dev-login?user=${user}&next=/`);
	await expect(page.getByTestId('firstlist').or(page.getByTestId('list-title'))).toBeVisible();
	return { context, page };
}

/** Create a list (first-list form or the nav form) and wait until it is open. */
export async function createList(page: Page, name: string): Promise<void> {
	const first = page.getByTestId('firstlist');
	if (await first.isVisible().catch(() => false)) {
		await first.fill(name);
		await first.press('Enter');
	} else {
		await page.getByTestId('newlist').fill(name);
		await page.getByTestId('newlist').press('Enter');
	}
	await expect(page.getByTestId('list-title')).toHaveText(name);
}

export async function openList(page: Page, name: string): Promise<void> {
	await page.getByTestId('list-link').filter({ hasText: name }).first().click();
	await expect(page.getByTestId('list-title')).toHaveText(name);
}

/** A fresh device with one brand-new list open. */
export async function freshList(browser: Browser, name = 'Test') {
	const d = await device(browser);
	const list = unique(name);
	await createList(d.page, list);
	return { ...d, list };
}

export const add = async (page: Page, text: string) => {
	await page.getByTestId('quickadd').fill(text);
	await page.getByTestId('quickadd').press('Enter');
};
export const item = (page: Page, name: string) =>
	page
		.getByTestId('item')
		.filter({ has: page.locator(`[data-name]`) })
		.and(page.locator(`[data-name="${name}"]`));
export const checkedItem = (page: Page, name: string) =>
	page.locator(`[data-testid="checked-item"][data-name="${name}"]`);
export const openItem = (page: Page, name: string) =>
	page.locator(`[data-testid="item"][data-name="${name}"]`);
export const openSheet = async (page: Page, name: string) => {
	await openItem(page, name)
		.getByRole('button', { name: /bearbeiten/ })
		.click();
	await expect(page.getByTestId('item-sheet')).toBeVisible();
};

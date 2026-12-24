import { expect, test } from '@playwright/test';
import { add, checkedItem, freshList, openItem } from './helpers';

const type = (page: import('@playwright/test').Page, text: string) =>
	page.getByTestId('quickadd').fill(text);

test('suggestions show the category icon, the name with the match in bold and details', async ({
	browser
}) => {
	const { page, context } = await freshList(browser);
	await add(page, '2 Milch @rewe');
	await expect(openItem(page, 'Milch')).toBeVisible();

	await type(page, 'mil');
	const row = page.getByTestId('suggestion').filter({ hasText: 'Milch' });
	await expect(row.getByTestId('suggestion-icon')).toBeVisible();
	await expect(row.locator('b')).toHaveText('Mil');
	await expect(row).toContainText('2'); // saved quantity
	await expect(row.getByRole('img', { name: 'REWE' })).toBeVisible(); // store badge
	await expect(row.getByTestId('suggestion-onlist')).toContainText('auf der Liste');
	await expect(row.getByTestId('suggestion-add')).toHaveCount(0);
	await context.close();
});

test('a ticked-off item shows when it was checked and an add icon, and choosing it re-adds', async ({
	browser
}) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Butter');
	await openItem(page, 'Butter').getByTestId('check').click();
	await expect(checkedItem(page, 'Butter')).toBeVisible();

	await type(page, 'but');
	const row = page.getByTestId('suggestion').filter({ hasText: 'Butter' });
	await expect(row).toContainText('Zuletzt abgehakt');
	await expect(row.getByTestId('suggestion-add')).toBeVisible();
	await row.click();
	await expect(openItem(page, 'Butter')).toBeVisible();
	await expect(page.getByTestId('item')).toHaveCount(1);
	await expect(page.getByTestId('quickadd')).toHaveValue('');
	await context.close();
});

test('a new name gets an "add" row with the guessed category, quantity and store', async ({
	browser
}) => {
	const { page, context } = await freshList(browser);
	await type(page, '2 Haferdrink @dm');
	const row = page.getByTestId('suggestion-new');
	await expect(row).toContainText('„Haferdrink“ hinzufügen');
	await expect(row.getByTestId('suggestion-icon')).toBeVisible();
	await expect(row.getByTestId('suggestion-qty')).toHaveText('2');
	await expect(row.getByRole('img', { name: 'dm' })).toBeVisible();
	await row.click();
	await expect(openItem(page, 'Haferdrink')).toBeVisible();
	await context.close();
});

test('the "add" row names the guessed category', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await type(page, 'Tomaten');
	await expect(page.getByTestId('suggestion-new')).toContainText('Obst & Gemüse');
	await context.close();
});

test('there is no "add" row for a name that is already on the list', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Käse');
	await expect(openItem(page, 'Käse')).toBeVisible();
	await type(page, 'kaese'); // same product, different spelling
	await expect(page.getByTestId('suggestion')).toHaveCount(1);
	await expect(page.getByTestId('suggestion-new')).toHaveCount(0);
	await context.close();
});

test('the keyboard reaches suggestions first and the "add" row last', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Milch');
	await add(page, 'Milchreis');
	await expect(openItem(page, 'Milchreis')).toBeVisible();

	await type(page, 'mil');
	const options = page.getByRole('option');
	await expect(options).toHaveCount(3); // Milch, Milchreis, add "mil"
	await page.keyboard.press('ArrowDown');
	await expect(options.first()).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('ArrowUp'); // wraps to the last row: add "mil"
	await expect(page.getByTestId('suggestion-new')).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(openItem(page, 'mil')).toBeVisible();

	// Enter with nothing highlighted still adds the typed text
	await add(page, 'Brot');
	await expect(openItem(page, 'Brot')).toBeVisible();
	await context.close();
});

test('the panel stays inside the visible area on a small screen', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	for (const n of ['Apfel A', 'Apfel B', 'Apfel C', 'Apfel D', 'Apfel E', 'Apfel F'])
		await add(page, n);
	await expect(page.getByTestId('item')).toHaveCount(6);
	await page.setViewportSize({ width: 390, height: 420 }); // as if the keyboard took half the screen
	await type(page, 'apfel');
	const panel = page.locator('#quickadd-suggestions');
	await expect(panel).toBeVisible();
	const box = (await panel.boundingBox())!;
	expect(box.y + box.height).toBeLessThanOrEqual(420);
	expect(await panel.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true); // it scrolls
	await context.close();
});

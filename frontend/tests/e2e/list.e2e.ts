import { expect, test } from '@playwright/test';
import { add, checkedItem, freshList, openItem, openSheet } from './helpers';

test('adding five items quickly with the keyboard only', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await page.keyboard.press('/'); // shortcut focuses the quick-add field
	await expect(page.getByTestId('quickadd')).toBeFocused();
	for (const name of ['Milch', 'Brot', 'Äpfel', 'Hähnchenbrustfilet', 'Klopapier']) {
		await page.keyboard.type(name);
		await page.keyboard.press('Enter'); // no waiting in between: entries must not get lost
	}
	await expect(page.getByTestId('item')).toHaveCount(5);
	await expect(page.getByTestId('quickadd')).toHaveValue('');
	// auto-categorised into several groups, in category order
	await expect(page.getByTestId('group')).toHaveCount(5);
	await context.close();
});

test('quantity and store are read from the input', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, '2 Milch @rewe');
	await expect(openItem(page, 'Milch')).toBeVisible();
	await expect(openItem(page, 'Milch').getByTestId('item-details')).toHaveText('2');
	await expect(openItem(page, 'Milch').getByRole('img', { name: 'REWE' })).toBeVisible();
	await add(page, 'Hack 500g @dm');
	await expect(openItem(page, 'Hack').getByTestId('item-details')).toHaveText('500 g');

	// store filter chips only list stores in use; items without a store stay visible
	await add(page, 'Salz');
	await page.getByTestId('chip-dm').click();
	await expect(openItem(page, 'Hack')).toBeVisible();
	await expect(openItem(page, 'Salz')).toBeVisible();
	await expect(openItem(page, 'Milch')).toHaveCount(0);
	await page.getByRole('button', { name: 'Alle' }).click();
	await expect(openItem(page, 'Milch')).toBeVisible();
	await context.close();
});

test('check, undo, and re-add from "Zuletzt abgehakt"', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Milch');
	await add(page, 'Brot');

	await openItem(page, 'Milch').getByTestId('check').click();
	await expect(openItem(page, 'Milch')).toHaveCount(0);
	await expect(checkedItem(page, 'Milch')).toContainText('abgehakt von Anna');
	await expect(page.getByTestId('toast')).toContainText('abgehakt');

	await page.getByTestId('toast-action').click(); // Rückgängig
	await expect(openItem(page, 'Milch')).toBeVisible();
	await expect(checkedItem(page, 'Milch')).toHaveCount(0);

	await openItem(page, 'Brot').getByTestId('check').click();
	await expect(checkedItem(page, 'Brot')).toBeVisible();
	await checkedItem(page, 'Brot').getByTestId('readd').click();
	await expect(openItem(page, 'Brot')).toBeVisible();
	await expect(checkedItem(page, 'Brot')).toHaveCount(0);
	await context.close();
});

test('typing the name of a ticked-off item offers it and puts it back', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Milch');
	await openItem(page, 'Milch').getByTestId('check').click();
	await expect(checkedItem(page, 'Milch')).toBeVisible();

	await page.getByTestId('quickadd').fill('mil');
	await expect(page.getByRole('option', { name: /Milch/ })).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(openItem(page, 'Milch')).toBeVisible();
	await expect(page.getByTestId('item')).toHaveCount(1); // re-added, not duplicated
	await context.close();
});

test('adding a name that is already open does not duplicate it', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Käse');
	await add(page, 'kaese');
	await expect(page.getByTestId('item')).toHaveCount(1);
	await expect(page.getByTestId('toast')).toContainText('steht schon auf der Liste');
	await context.close();
});

test('a "this time only" override is dropped once the item is ticked off', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, '1 Milch');
	await expect(openItem(page, 'Milch').getByTestId('item-details')).toHaveText('1');

	await openSheet(page, 'Milch');
	await page.getByTestId('once-toggle').check();
	await page.getByTestId('field-quantity').fill('3');
	await page.getByTestId('field-quantity').blur();
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('item-sheet')).toHaveCount(0);
	await expect(openItem(page, 'Milch').getByTestId('item-details')).toHaveText('3');
	await expect(openItem(page, 'Milch').getByTestId('once-badge')).toBeVisible();

	await openItem(page, 'Milch').getByTestId('check').click();
	await checkedItem(page, 'Milch').getByTestId('readd').click();
	await expect(openItem(page, 'Milch').getByTestId('item-details')).toHaveText('1'); // saved value again
	await expect(openItem(page, 'Milch').getByTestId('once-badge')).toHaveCount(0);

	// and the saved value itself was never touched
	await openSheet(page, 'Milch');
	await expect(page.getByTestId('field-quantity')).toHaveValue('1');
	await context.close();
});

test('editing saved values, and resetting an override', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Butter');
	await openSheet(page, 'Butter');
	await page.getByTestId('field-brand').fill('Kerrygold');
	await page.getByTestId('field-note').fill('ungesalzen');
	await page.getByTestId('store-aldi').click();
	await page.keyboard.press('Escape');
	await expect(openItem(page, 'Butter')).toContainText('Kerrygold');
	await expect(openItem(page, 'Butter')).toContainText('ungesalzen');
	await expect(openItem(page, 'Butter').getByRole('img', { name: 'ALDI' })).toBeVisible();

	await openSheet(page, 'Butter');
	await page.getByTestId('once-toggle').check();
	await page.getByTestId('store-rewe').click();
	await expect(page.getByTestId('once-reset')).toBeVisible();
	await page.getByTestId('once-reset').click();
	await page.keyboard.press('Escape');
	await expect(openItem(page, 'Butter').getByRole('img', { name: 'ALDI' })).toBeVisible();
	await expect(openItem(page, 'Butter').getByTestId('once-badge')).toHaveCount(0);
	await context.close();
});

test('a category change survives a reload; custom categories can be created', async ({
	browser
}) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Zeug');
	await openSheet(page, 'Zeug');
	await expect(page.getByTestId('category-selected')).toHaveText('Sonstiges');
	await page.getByTestId('cat-getraenke').click();
	await expect(page.getByTestId('category-selected')).toHaveText('Getränke');

	await page.getByTestId('cat-new').click();
	await page.getByTestId('cat-name').fill('Bastelbedarf');
	await page.getByTestId('cat-create').click();
	await expect(page.getByTestId('category-selected')).toHaveText('Bastelbedarf');
	await page.getByTestId('cat-getraenke').click();
	await expect(page.getByTestId('category-selected')).toHaveText('Getränke'); // committed locally
	await page.keyboard.press('Escape');

	await page.reload();
	await expect(openItem(page, 'Zeug')).toBeVisible();
	await openSheet(page, 'Zeug');
	await expect(page.getByTestId('category-selected')).toHaveText('Getränke');
	await expect(page.getByRole('button', { name: 'Bastelbedarf' })).toBeVisible(); // custom one persisted
	await context.close();
});

test('renaming to an existing name is refused and rolled back', async ({ browser }) => {
	const { page, context } = await freshList(browser);
	await add(page, 'Milch');
	await add(page, 'Butter');
	await openSheet(page, 'Butter');
	await page.getByTestId('field-name').fill('milch');
	await page.getByTestId('field-name').blur();
	await expect(
		page.getByTestId('toast').filter({ hasText: 'Diesen Namen gibt es schon' })
	).toBeVisible();
	await expect(page.getByTestId('field-name')).toHaveValue('Butter');
	await context.close();
});

test('lists can be renamed and deleted', async ({ browser }) => {
	const { page, context, list } = await freshList(browser);
	await page.getByTestId('list-menu').click();
	await page.getByTestId('menu-rename').click();
	await page.getByTestId('rename-input').fill(`${list} neu`);
	await page.getByTestId('rename-input').press('Enter');
	await expect(page.getByTestId('list-title')).toHaveText(`${list} neu`);

	await page.getByTestId('list-menu').click();
	await page.getByTestId('menu-delete').click();
	await page.getByTestId('confirm-delete').click();
	await expect(page.getByTestId('list-link').filter({ hasText: list })).toHaveCount(0);
	await context.close();
});

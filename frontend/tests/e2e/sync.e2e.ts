import { expect, test } from '@playwright/test';
import { add, checkedItem, createList, device, openItem, openList, unique } from './helpers';

test('a change on one device appears on another within a second or two', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Live');

	await createList(a.page, list);
	await add(a.page, 'Milch');
	await expect(openItem(a.page, 'Milch')).toBeVisible();

	await expect(b.page.getByTestId('list-link').filter({ hasText: list })).toBeVisible({
		timeout: 3000
	});
	await openList(b.page, list);
	await expect(openItem(b.page, 'Milch')).toBeVisible({ timeout: 3000 });

	await openItem(b.page, 'Milch').getByTestId('check').click();
	await expect(checkedItem(a.page, 'Milch')).toBeVisible({ timeout: 3000 });
	await expect(checkedItem(a.page, 'Milch')).toContainText('abgehakt von Anna');

	await a.context.close();
	await b.context.close();
});

test('changes made offline are kept, shown at once, and delivered after reconnecting', async ({
	browser
}) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Offline');
	await createList(a.page, list);
	await add(a.page, 'Online');
	await openList(b.page, list);
	await expect(openItem(b.page, 'Online')).toBeVisible({ timeout: 3000 });

	await a.context.setOffline(true);
	await add(a.page, 'Brot');
	await add(a.page, 'Butter');
	await expect(openItem(a.page, 'Brot')).toBeVisible(); // optimistic
	await expect(a.page.getByTestId('status-pill')).toContainText('2 Änderungen warten');
	await expect(openItem(b.page, 'Brot')).toHaveCount(0);

	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 8000 });
	await expect(openItem(b.page, 'Brot')).toBeVisible({ timeout: 5000 });
	await expect(openItem(b.page, 'Butter')).toBeVisible();

	await a.context.close();
	await b.context.close();
});

test('the same product added offline on two devices ends up as one item', async ({ browser }) => {
	const a = await device(browser);
	const b = await device(browser);
	const list = unique('Dupes');
	await createList(a.page, list);
	await add(a.page, 'Start');
	await openList(b.page, list);
	await expect(openItem(b.page, 'Start')).toBeVisible({ timeout: 3000 });

	await a.context.setOffline(true);
	await b.context.setOffline(true);
	await add(a.page, 'Käse');
	await add(b.page, 'käse');
	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 8000 });
	await b.context.setOffline(false);
	await expect(b.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 8000 });

	for (const { page } of [a, b]) {
		await expect(page.getByTestId('item').filter({ hasText: /käse/i })).toHaveCount(1, {
			timeout: 5000
		});
	}
	await a.context.close();
	await b.context.close();
});

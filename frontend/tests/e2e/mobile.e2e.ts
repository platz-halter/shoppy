import { expect, test } from '@playwright/test';
import { add, createList, device, openItem, openSheet, unique } from './helpers';

test.describe('phone layout', () => {
	test('nav drawer, quick add and the bottom sheet work at 390 px', async ({ browser }) => {
		const { page, context } = await device(browser, 'anna', {
			viewport: { width: 390, height: 844 }
		});
		await expect(page.getByTestId('newlist')).toBeHidden(); // sidebar is hidden on phones (drawer instead)
		const name = unique('Handy');
		// first-list form is shown when there are no lists, otherwise use the drawer
		if (await page.getByTestId('firstlist').isVisible()) await createList(page, name);
		else {
			await page.getByTestId('open-nav').click();
			const input = page.getByTestId('drawer').getByTestId('newlist');
			await input.fill(name);
			await input.press('Enter');
			await expect(page.getByTestId('list-title')).toHaveText(name);
		}
		await expect(page.getByTestId('drawer')).toHaveCount(0); // closed after navigating

		await add(page, 'Milch');
		await expect(openItem(page, 'Milch')).toBeVisible();
		// no horizontal scrolling
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);

		await openSheet(page, 'Milch');
		const box = await page.getByTestId('item-sheet').boundingBox();
		expect(box!.y + box!.height).toBeGreaterThan(800); // docked to the bottom edge
		expect(box!.width).toBeGreaterThanOrEqual(388);
		await context.close();
	});
});

import { expect, test, type Page } from '@playwright/test';
import { add, createList, device, openItem, openList, openSheet, unique } from './helpers';

// 8x8 red PNG
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGM8ISfHgA0wYRUdtBIA0MoBFD5jqJkAAAAASUVORK5CYII=',
	'base64'
);
const file = { name: 'foto.png', mimeType: 'image/png', buffer: PNG };

async function addPhoto(page: Page, via: 'photo-gallery' | 'photo-camera' = 'photo-gallery') {
	await page.getByTestId(via).setInputFiles(file);
}

test('a photo is uploaded, becomes the item avatar, is visible to members and can be deleted', async ({
	browser
}) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	const list = unique('Fotos');
	await createList(anna.page, list);
	await add(anna.page, 'Tomaten');
	await expect(openItem(anna.page, 'Tomaten')).toBeVisible();

	// share with Ben via the picker
	await anna.page.getByTestId('share-open').click();
	await anna.page.getByTestId('user-search').fill('ben');
	await anna.page.getByTestId('user-result').first().click();
	await expect(anna.page.getByTestId('member')).toHaveCount(2);
	await anna.page.keyboard.press('Escape');

	await openSheet(anna.page, 'Tomaten');
	await addPhoto(anna.page);
	await expect(anna.page.getByTestId('photo')).toHaveCount(1);
	await expect(anna.page.getByTestId('photo-pending')).toHaveCount(0);
	// the image really loads (not a broken thumbnail)
	await expect
		.poll(() =>
			anna.page
				.getByTestId('photo')
				.locator('img')
				.evaluate((i: HTMLImageElement) => i.naturalWidth)
		)
		.toBeGreaterThan(0);
	await anna.page.getByTestId('photo').locator('button').first().click();
	await expect(anna.page.getByTestId('photo-full')).toBeVisible();
	await anna.page.keyboard.press('Escape');
	await expect(anna.page.getByTestId('photo-full')).toHaveCount(0);
	await expect(anna.page.getByTestId('item-sheet')).toBeVisible(); // Esc closed only the viewer
	await anna.page.keyboard.press('Escape');
	await expect(openItem(anna.page, 'Tomaten').getByTestId('item-photo')).toBeVisible();

	await openList(ben.page, list);
	await expect(openItem(ben.page, 'Tomaten').getByTestId('item-photo')).toBeVisible({
		timeout: 5000
	});
	await expect
		.poll(() =>
			openItem(ben.page, 'Tomaten')
				.getByTestId('item-photo')
				.evaluate((i: HTMLImageElement) => i.naturalWidth)
		)
		.toBeGreaterThan(0);

	await openSheet(anna.page, 'Tomaten');
	await anna.page.getByTestId('photo-delete').click();
	await expect(anna.page.getByTestId('photo')).toHaveCount(0);
	await expect(openItem(ben.page, 'Tomaten').getByTestId('item-photo')).toHaveCount(0, {
		timeout: 5000
	});

	await anna.context.close();
	await ben.context.close();
});

test('a photo taken offline on a brand-new item uploads after reconnecting', async ({
	browser
}) => {
	const a = await device(browser, 'anna');
	const list = unique('Offline-Foto');
	await createList(a.page, list);
	await add(a.page, 'Start');
	await expect(openItem(a.page, 'Start')).toBeVisible();

	await a.context.setOffline(true);
	await add(a.page, 'Gurke'); // the item itself only exists locally
	await expect(openItem(a.page, 'Gurke')).toBeVisible();
	await openSheet(a.page, 'Gurke');
	await addPhoto(a.page, 'photo-camera');
	await expect(a.page.getByTestId('photo-pending')).toHaveCount(1);
	await expect(a.page.getByTestId('photo-pending')).toContainText('wartet auf Upload');
	await a.page.keyboard.press('Escape');

	// still queued after a reload while offline
	await a.page.reload();
	await openSheet(a.page, 'Gurke');
	await expect(a.page.getByTestId('photo-pending')).toHaveCount(1);
	await a.page.keyboard.press('Escape');

	await a.context.setOffline(false);
	await expect(a.page.getByTestId('status-pill')).toHaveCount(0, { timeout: 10000 });
	await expect(openItem(a.page, 'Gurke').getByTestId('item-photo')).toBeVisible({
		timeout: 10000
	});
	await openSheet(a.page, 'Gurke');
	await expect(a.page.getByTestId('photo')).toHaveCount(1);
	await expect(a.page.getByTestId('photo-pending')).toHaveCount(0);

	await a.context.close();
});

test('a file that is not an image is rejected with a message', async ({ browser }) => {
	const a = await device(browser, 'anna');
	await createList(a.page, unique('Kein Bild'));
	await add(a.page, 'Mehl');
	await expect(openItem(a.page, 'Mehl')).toBeVisible();
	await openSheet(a.page, 'Mehl');
	await a.page.getByTestId('photo-gallery').setInputFiles({
		name: 'x.png',
		mimeType: 'image/png',
		buffer: Buffer.from('definitely not a png')
	});
	await expect(a.page.getByText('kein Bild').first()).toBeVisible({ timeout: 5000 });
	await expect(a.page.getByTestId('photo')).toHaveCount(0);
	await expect(a.page.getByTestId('photo-pending')).toHaveCount(0);
	await a.context.close();
});

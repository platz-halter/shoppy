import { expect, test, type Page } from '@playwright/test';
import { add, checkedItem, createList, device, openItem, openList, unique } from './helpers';

async function openShare(page: Page) {
	await page.getByTestId('share-open').click();
	await expect(page.getByTestId('share-dialog')).toBeVisible();
}

async function makeInvite(page: Page): Promise<string> {
	await openShare(page);
	await page.getByTestId('invite-create').click();
	const url = await page.getByTestId('invite-url').inputValue();
	expect(url).toMatch(/\/invite\/[\w-]+$/);
	await page.keyboard.press('Escape');
	return url;
}

test('invite link: Ben (who already has a list) joins and sees everything, both see live changes', async ({
	browser
}) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	// Ben has his own list with an item, so his sync cursor is well past 0.
	await createList(ben.page, unique('Bens eigene'));
	await add(ben.page, 'Eigenes');
	await expect(openItem(ben.page, 'Eigenes')).toBeVisible();

	const list = unique('Familie');
	await createList(anna.page, list);
	await add(anna.page, 'Milch');
	await add(anna.page, 'Brot');
	await expect(openItem(anna.page, 'Brot')).toBeVisible();
	const url = await makeInvite(anna.page);

	await ben.page.goto(url);
	await expect(ben.page.getByTestId('invite-page')).toContainText('Anna');
	await expect(ben.page.getByTestId('invite-page')).toContainText(list);
	await ben.page.getByTestId('invite-join').click();
	await expect(ben.page.getByTestId('list-title')).toHaveText(list);
	await expect(openItem(ben.page, 'Milch')).toBeVisible();
	await expect(openItem(ben.page, 'Brot')).toBeVisible();

	// live in both directions
	await add(anna.page, 'Butter');
	await expect(openItem(ben.page, 'Butter')).toBeVisible({ timeout: 4000 });
	await openItem(ben.page, 'Milch').getByTestId('check').click();
	await expect(checkedItem(anna.page, 'Milch')).toBeVisible({ timeout: 4000 });
	await expect(checkedItem(anna.page, 'Milch')).toContainText('abgehakt von Ben');
	// and the adder initial shows now that the list is shared
	await expect(openItem(anna.page, 'Brot').locator('[title^="hinzugefügt von"]')).toBeVisible();

	// the link was single-use: a third visit (Anna herself counts as an existing member) is fine,
	// but it must not be listed as a fresh invite any more
	await openShare(anna.page);
	await expect(anna.page.getByTestId('member')).toHaveCount(2);
	await expect(anna.page.getByTestId('invite-list')).toHaveCount(0);

	await anna.context.close();
	await ben.context.close();
});

test('an invalid or revoked invite link is refused', async ({ browser }) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	await createList(anna.page, unique('Widerruf'));
	await openShare(anna.page);
	await anna.page.getByTestId('invite-create').click();
	const url = await anna.page.getByTestId('invite-url').inputValue();
	await anna.page.getByTestId('invite-revoke').click();
	await expect(anna.page.getByTestId('invite-list')).toHaveCount(0);

	await ben.page.goto(url);
	await expect(ben.page.getByTestId('invite-invalid')).toBeVisible();
	await ben.page.goto('/invite/not-a-real-token');
	await expect(ben.page.getByTestId('invite-invalid')).toBeVisible();

	await anna.context.close();
	await ben.context.close();
});

test('owner adds a known user, changes the role, removes them; they lose the list at once', async ({
	browser
}) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	const list = unique('Picker');
	await createList(anna.page, list);
	await add(anna.page, 'Eier');
	await expect(openItem(anna.page, 'Eier')).toBeVisible();

	await openShare(anna.page);
	await anna.page.getByTestId('user-search').fill('be');
	await anna.page.getByTestId('user-result').filter({ hasText: 'Ben' }).click();
	await expect(anna.page.getByTestId('member')).toHaveCount(2);
	await anna.page.keyboard.press('Escape');

	await openList(ben.page, list);
	await expect(openItem(ben.page, 'Eier')).toBeVisible({ timeout: 4000 });
	// an editor sees no management controls
	await openShare(ben.page);
	await expect(ben.page.getByTestId('invite-create')).toHaveCount(0);
	await expect(ben.page.getByTestId('user-search')).toHaveCount(0);
	await ben.page.keyboard.press('Escape');

	await openShare(anna.page);
	const row = anna.page.getByTestId('member').filter({ hasText: 'Ben' });
	await row.getByTestId('toggle-role').click();
	await expect(row).toContainText('Besitzer');
	await row.getByTestId('toggle-role').click();
	await expect(row).toContainText('Bearbeiter');
	await row.getByTestId('remove-member').click();
	await expect(anna.page.getByTestId('member')).toHaveCount(1);

	await expect(ben.page.getByTestId('list-link').filter({ hasText: list })).toHaveCount(0, {
		timeout: 4000
	});
	await expect(ben.page.getByText('Diese Liste gibt es nicht')).toBeVisible();

	await anna.context.close();
	await ben.context.close();
});

test('a member can leave a list; the last owner cannot', async ({ browser }) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	const list = unique('Verlassen');
	await createList(anna.page, list);
	await openShare(anna.page);
	await anna.page.getByTestId('user-search').fill('ben');
	await anna.page.getByTestId('user-result').first().click();
	await expect(anna.page.getByTestId('member')).toHaveCount(2);

	await openList(ben.page, list);
	await openShare(ben.page);
	await ben.page.getByTestId('leave-list').click();
	await ben.page.getByTestId('confirm-leave').click();
	await expect(ben.page.getByTestId('list-link').filter({ hasText: list })).toHaveCount(0, {
		timeout: 4000
	});
	await expect(anna.page.getByTestId('member')).toHaveCount(1, { timeout: 4000 });

	// Anna is the only owner: leaving is refused with a message
	await anna.page.getByTestId('leave-list').click();
	await anna.page.getByTestId('confirm-leave').click();
	await expect(anna.page.getByText('mindestens einen Besitzer')).toBeVisible();
	await expect(anna.page.getByTestId('share-dialog')).toBeVisible();

	await anna.context.close();
	await ben.context.close();
});

test('history shows who did what, grouped by day', async ({ browser }) => {
	const anna = await device(browser, 'anna');
	const ben = await device(browser, 'ben');
	const list = unique('Verlauf');
	await createList(anna.page, list);
	await openShare(anna.page);
	await anna.page.getByTestId('user-search').fill('ben');
	await anna.page.getByTestId('user-result').first().click();
	await expect(anna.page.getByTestId('member')).toHaveCount(2);
	await anna.page.keyboard.press('Escape');
	await add(anna.page, 'Milch');
	await openList(ben.page, list);
	await expect(openItem(ben.page, 'Milch')).toBeVisible({ timeout: 4000 });
	await openItem(ben.page, 'Milch').getByTestId('check').click();
	await expect(checkedItem(anna.page, 'Milch')).toBeVisible({ timeout: 4000 });

	await anna.page.getByTestId('list-menu').click();
	await anna.page.getByTestId('menu-history').click();
	const events = anna.page.getByTestId('history-event');
	await expect(events.first()).toContainText('Ben hat „Milch“ abgehakt');
	await expect(anna.page.getByTestId('history-list')).toContainText('Anna hat „Milch“ hinzugefügt');
	await expect(anna.page.getByTestId('history-list')).toContainText('Anna hat Ben hinzugefügt');
	await expect(anna.page.getByTestId('history-list')).toContainText('Heute');
	await anna.page.getByTestId('history-back').click();
	await expect(anna.page.getByTestId('list-title')).toHaveText(list);

	await anna.context.close();
	await ben.context.close();
});

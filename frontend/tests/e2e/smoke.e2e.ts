import { expect, test } from '@playwright/test';

test('the backend is up and an anonymous visitor gets the login screen', async ({
	page,
	request
}) => {
	expect((await request.get('/api/health')).ok()).toBe(true);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Willkommen bei shoppy' })).toBeVisible();
	await expect(page.getByTestId('login-anna')).toBeVisible(); // dev mode offers the test users
});

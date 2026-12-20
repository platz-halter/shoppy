import { expect, test } from '@playwright/test';

test('app shell loads and reaches the backend', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'shoppy' })).toBeVisible();
	await expect(page.getByTestId('backend-status')).toHaveText('Server: ok');
});

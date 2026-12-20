import { expect, test } from '@playwright/test';

test('a failed sign-in shows a readable message', async ({ page }) => {
	await page.goto('/?auth_error=denied');
	// dev mode serves the login screen only when not signed in
	await expect(page.getByTestId('login-error')).toContainText('Zugriff');
});

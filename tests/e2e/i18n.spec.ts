import { test, expect } from '@playwright/test';

const WEB = process.env.WEB_URL || 'http://localhost:3000';
const BASE_DOMAIN = process.env.TENANT_BASE_DOMAIN || 'app.localhost';
const WEB_PORT = new URL(WEB).port || '3000';
const ACME_WEB = `http://acme.${BASE_DOMAIN}:${WEB_PORT}`;
const LOCALE_COOKIE = 'platform_locale';

test.describe('UI locales', () => {
  test.use({ locale: 'en-US' });

  test('renders English from the browser language', async ({ page }) => {
    await page.goto(`${ACME_WEB}/login`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Sign in to Acme');
    await expect(page.getByRole('link', { name: /Continue with SSO/u })).toBeVisible();
  });

  test('stores an explicit locale and keeps it across reloads', async ({ context, page }) => {
    await page.goto(`${ACME_WEB}/login`);
    await page.getByRole('button', { name: 'Español' }).click();

    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Entrar en Acme');
    const cookies = await context.cookies(ACME_WEB);
    expect(cookies.find((cookie) => cookie.name === LOCALE_COOKIE)?.value).toBe('es');

    // The cookie wins over Accept-Language, which remains en-US in this context.
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Entrar en Acme');
  });
});

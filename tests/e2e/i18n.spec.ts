import { test, expect, type APIRequestContext, type BrowserContext } from '@playwright/test';

const API = process.env.API_URL || 'http://127.0.0.1:4000';
const WEB = process.env.WEB_URL || 'http://localhost:3000';
const BASE_DOMAIN = process.env.TENANT_BASE_DOMAIN || 'app.localhost';
const WEB_PORT = new URL(WEB).port || '3000';
const ACME_WEB = `http://acme.${BASE_DOMAIN}:${WEB_PORT}`;
const LOCALE_COOKIE = 'platform_locale';
const SESSION_COOKIE = 'platform_web_session';

async function signIn(
  context: BrowserContext,
  request: APIRequestContext,
  userId: string,
): Promise<void> {
  const response = await request.post(`${API}/v1/auth/dev-login`, {
    headers: { host: `acme.${BASE_DOMAIN}`, 'content-type': 'application/json' },
    data: { userId },
  });
  expect(response.status()).toBe(200);
  const setCookie = (await response.headersArray()).find(
    (header) => header.name.toLowerCase() === 'set-cookie',
  )?.value;
  const token = setCookie?.match(/platform_session=([^;]+)/u)?.[1];
  if (!token) throw new Error('API did not return a session cookie');
  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: token,
      url: ACME_WEB,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}

test.describe('UI locales', () => {
  test.use({ locale: 'en-US' });

  test('renders English from the browser language', async ({ page }) => {
    await page.goto(`${ACME_WEB}/login`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Sign in to Acme');
    await expect(page.getByRole('link', { name: /Continue with SSO/u })).toBeVisible();
  });

  test('renders the signed-in shell and dashboard in English', async ({
    context,
    page,
    request,
  }) => {
    await signIn(context, request, 'user-alice');
    await page.goto(`${ACME_WEB}/`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Hello, Alice Owner');
    await expect(page.getByRole('navigation')).toContainText('Dashboard');
    await expect(page.getByRole('link', { name: 'Orders', exact: true })).toBeVisible();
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

import { test, expect, type APIRequestContext, type BrowserContext } from '@playwright/test';

const API = process.env.API_URL || 'http://127.0.0.1:4000';
const WEB = process.env.WEB_URL || 'http://localhost:3000';
const BASE_DOMAIN = process.env.TENANT_BASE_DOMAIN || 'app.localhost';
const WEB_PORT = new URL(WEB).port || '3000';
const ACME_WEB = `http://acme.${BASE_DOMAIN}:${WEB_PORT}`;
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

test.describe('tenant settings', () => {
  test('an owner can edit and persist the tenant settings', async ({ context, page, request }) => {
    await signIn(context, request, 'user-alice');
    await page.goto(`${ACME_WEB}/settings`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ajustes');

    await page.getByLabel('Nombre visible').fill('Acme Labs E2E');
    await page.getByLabel('Idioma de la interfaz').selectOption('es');
    await page.getByLabel('Zona horaria').fill('Europe/Madrid');
    await page.getByLabel('Color primario').fill('#2563eb');
    await page.getByRole('button', { name: 'Guardar ajustes' }).click();

    await page.waitForURL(/\/settings\?ok=saved/u);
    await expect(page.getByRole('status').filter({ hasText: 'Ajustes guardados' })).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Nombre visible')).toHaveValue('Acme Labs E2E');
    await expect(page.getByLabel('Idioma de la interfaz')).toHaveValue('es');
    await expect(page.getByLabel('Zona horaria')).toHaveValue('Europe/Madrid');
    await expect(page.getByLabel('Color primario')).toHaveValue('#2563eb');
  });

  test('a reader sees the values without the edit form or navigation entry', async ({
    context,
    page,
    request,
  }) => {
    await signIn(context, request, 'user-acme-only');
    await page.goto(`${ACME_WEB}/settings`);
    await expect(page.getByText('Ajustes de solo lectura')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Guardar ajustes' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ajustes', exact: true })).toHaveCount(0);
  });
});

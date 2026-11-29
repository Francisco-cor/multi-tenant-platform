import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EmailAdapter, EmailMessage } from '@platform/notifications';
import { buildApp } from './app.js';

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookieValue = Array.isArray(value) ? value[0] : value;
  if (typeof cookieValue !== 'string') throw new Error('session_cookie_missing');
  return cookieValue.split(';', 1)[0] ?? '';
}

async function loginAs(app: ReturnType<typeof buildApp>, userId: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/dev-login',
    payload: { userId },
  });
  expect(response.statusCode).toBe(200);
  return sessionCookie(response);
}

async function selectAcme(app: ReturnType<typeof buildApp>, cookie: string): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/switch-organization',
    headers: { cookie },
    payload: { slug: 'acme' },
  });
  expect(response.statusCode).toBe(200);
}

describe('invitation email delivery', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('emails the raw invitation URL while still returning 201', async () => {
    vi.stubEnv('WEB_PUBLIC_URL', 'http://app.localhost:4321');
    vi.stubEnv('APP_NAME', 'Platform Test');
    const messages: EmailMessage[] = [];
    const emailAdapter: EmailAdapter = {
      async send(message) {
        messages.push(message);
      },
    };
    const app = buildApp({ allowDevLogin: true, emailAdapter });
    const cookie = await loginAs(app, 'user-alice');
    await selectAcme(app, cookie);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/members/invitations',
      headers: { host: 'acme.app.localhost', cookie },
      payload: { email: 'invitee@example.test', role: 'operator' },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as { token?: string; invitation: { email: string } };
    expect(body.token).toBeTruthy();
    expect(messages).toHaveLength(1);
    const sent = messages[0]!;
    expect(sent.to).toBe('invitee@example.test');
    expect(sent.subject).toContain('Platform Test');
    expect(sent.text).toContain('Acme Industries');
    expect(sent.text).toContain('operator');
    expect(sent.text).toContain(`http://acme.app.localhost:4321/invitations/${body.token}`);

    await app.close();
  });

  it('keeps the invitation when email delivery fails', async () => {
    vi.stubEnv('WEB_PUBLIC_URL', 'http://app.localhost:4321');
    const emailAdapter: EmailAdapter = {
      async send() {
        throw new Error('mail provider offline');
      },
    };
    const app = buildApp({ allowDevLogin: true, emailAdapter });
    const cookie = await loginAs(app, 'user-alice');
    await selectAcme(app, cookie);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/members/invitations',
      headers: { host: 'acme.app.localhost', cookie },
      payload: { email: 'invitee@example.test', role: 'operator' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      invitation: { email: 'invitee@example.test', role: 'operator' },
    });

    await app.close();
  });
});

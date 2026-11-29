import { describe, expect, it } from 'vitest';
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

async function invite(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  email: string,
): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/members/invitations',
    headers: { host: 'acme.app.localhost', cookie },
    payload: { email, role: 'operator' },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { token?: string };
  if (!body.token) throw new Error('dev_invitation_token_missing');
  return body.token;
}

describe('invitation acceptance', () => {
  it('adds the signed-in invitee to the organization and rejects reuse', async () => {
    const app = buildApp({ allowDevLogin: true });
    const owner = await loginAs(app, 'user-alice');
    await selectAcme(app, owner);
    const token = await invite(app, owner, 'contoso-only@example.test');

    const invitee = await loginAs(app, 'user-contoso-only');
    const accepted = await app.inject({
      method: 'POST',
      url: `/v1/members/invitations/${token}/accept`,
      headers: { host: 'acme.app.localhost', cookie: invitee },
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({ membership: { role: 'operator', status: 'active' } });

    const replay = await app.inject({
      method: 'POST',
      url: `/v1/members/invitations/${token}/accept`,
      headers: { host: 'acme.app.localhost', cookie: invitee },
    });
    expect(replay.statusCode).toBe(400);
    expect(replay.json()).toMatchObject({ error: { code: 'INVITATION_INVALID' } });

    await app.close();
  });

  it('distinguishes an email mismatch from an unknown or expired token', async () => {
    const app = buildApp({ allowDevLogin: true });
    const owner = await loginAs(app, 'user-alice');
    await selectAcme(app, owner);
    const token = await invite(app, owner, 'someone-else@example.test');

    const otherUser = await loginAs(app, 'user-acme-only');
    const mismatch = await app.inject({
      method: 'POST',
      url: `/v1/members/invitations/${token}/accept`,
      headers: { host: 'acme.app.localhost', cookie: otherUser },
    });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json()).toMatchObject({ error: { code: 'INVITATION_EMAIL_MISMATCH' } });

    const unknown = await app.inject({
      method: 'POST',
      url: '/v1/members/invitations/unknown-token-value-123456/accept',
      headers: { host: 'acme.app.localhost', cookie: otherUser },
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ error: { code: 'INVITATION_INVALID' } });

    // A token for acme presented on the contoso host must not resolve.
    const wrongTenant = await app.inject({
      method: 'POST',
      url: `/v1/members/invitations/${token}/accept`,
      headers: { host: 'contoso.app.localhost', cookie: otherUser },
    });
    expect(wrongTenant.statusCode).toBe(400);
    expect(wrongTenant.json()).toMatchObject({ error: { code: 'INVITATION_INVALID' } });

    await app.close();
  });
});

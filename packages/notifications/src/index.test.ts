import { describe, expect, it, vi } from 'vitest';
import {
  ConsoleEmailAdapter,
  createEmailAdapter,
  HttpEmailAdapter,
  NoopEmailAdapter,
  renderInvitationEmail,
} from './index.js';

const message = {
  to: 'new@example.test',
  subject: 'Invitation',
  text: 'Accept https://app.example.test/invitations/super-secret-token',
};

function mockResponse(status: number): Response {
  return { ok: status >= 200 && status < 300, status } as Response;
}

describe('renderInvitationEmail', () => {
  it('renders the invitation URL in text and escapes HTML fields', () => {
    const rendered = renderInvitationEmail({
      appName: 'Acme <Platform> & "Co"',
      organizationName: '<Acme & Sons>',
      role: 'admin<script>',
      inviteUrl: 'https://app.example.test/invitations/token-value?next=%2Fdashboard&x=1',
      expiresAt: Date.UTC(2026, 11, 1, 12, 0, 0),
    });

    expect(rendered.subject).toContain('<Acme & Sons>');
    expect(rendered.text).toContain(
      'https://app.example.test/invitations/token-value?next=%2Fdashboard&x=1',
    );
    expect(rendered.text).toContain('admin<script>');
    expect(rendered.text).toContain('Tue, 01 Dec 2026 12:00:00 GMT');
    expect(rendered.html).toContain('&lt;Acme &amp; Sons&gt;');
    expect(rendered.html).toContain('admin&lt;script&gt;');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain(
      'https://app.example.test/invitations/token-value?next=%2Fdashboard&amp;x=1',
    );
  });

  it('rejects non-http invitation URLs', () => {
    expect(() =>
      renderInvitationEmail({
        appName: 'Platform',
        organizationName: 'Acme',
        role: 'operator',
        inviteUrl: 'javascript:alert(1)',
        expiresAt: Date.now(),
      }),
    ).toThrow('invite_url_invalid');
  });
});

describe('email adapters', () => {
  it('noop drops messages without logging', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      await new NoopEmailAdapter().send(message);
      expect(info).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
  });

  it('console logs recipient and subject but never the body', async () => {
    const lines: string[] = [];
    await new ConsoleEmailAdapter((line) => lines.push(line)).send(message);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('new@example.test');
    expect(lines[0]).toContain('Invitation');
    expect(lines[0]).not.toContain('super-secret-token');
  });

  it('selects the adapter from the environment', () => {
    expect(createEmailAdapter({})).toBeInstanceOf(NoopEmailAdapter);
    expect(createEmailAdapter({ EMAIL_PROVIDER: 'console' })).toBeInstanceOf(ConsoleEmailAdapter);
    expect(
      createEmailAdapter({
        EMAIL_PROVIDER: 'http',
        EMAIL_HTTP_ENDPOINT: 'https://mail.example.test/send',
      }),
    ).toBeInstanceOf(HttpEmailAdapter);
    expect(() => createEmailAdapter({ EMAIL_PROVIDER: 'http' })).toThrow(
      'email_http_endpoint_required',
    );
    expect(() => createEmailAdapter({ EMAIL_PROVIDER: 'smtp' })).toThrow(
      'email_provider_unsupported',
    );
  });
});

describe('HttpEmailAdapter', () => {
  it('posts JSON with the optional bearer token and sender', async () => {
    const fetchMock = vi.fn(async () => mockResponse(202));
    const adapter = new HttpEmailAdapter({
      endpoint: 'https://mail.example.test/send',
      token: 'bearer-secret',
      from: 'Platform <noreply@example.test>',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await adapter.send({ ...message, html: '<p>Hello</p>' });

    const call = (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>)[0];
    if (!call) throw new Error('fetch_not_called');
    const [url, init] = call;
    expect(url).toBe('https://mail.example.test/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer bearer-secret');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: 'Platform <noreply@example.test>',
      ...message,
      html: '<p>Hello</p>',
    });
  });

  it('maps non-2xx responses to a delivery error', async () => {
    const fetchMock = vi.fn(async () => mockResponse(503));
    const adapter = new HttpEmailAdapter({
      endpoint: 'https://mail.example.test/send',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(adapter.send(message)).rejects.toThrow('email_http_delivery_failed:503');
  });

  it('maps network failures to a delivery error', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const adapter = new HttpEmailAdapter({
      endpoint: 'https://mail.example.test/send',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(adapter.send(message)).rejects.toThrow('email_http_delivery_failed:network');
  });
});

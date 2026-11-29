export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailAdapter {
  send(message: EmailMessage): Promise<void>;
  close?(): Promise<void>;
}

export type EmailProvider = 'noop' | 'console' | 'http';

export interface EmailAdapterEnvironment {
  EMAIL_PROVIDER?: string | undefined;
  EMAIL_FROM?: string | undefined;
  EMAIL_HTTP_ENDPOINT?: string | undefined;
  EMAIL_HTTP_TOKEN?: string | undefined;
}

export type ConsoleEmailLog = (line: string) => void;

const EMAIL_HTTP_TIMEOUT_MS = 10_000;

/** Drops every message. The default keeps local/test setups free of outbound email. */
export class NoopEmailAdapter implements EmailAdapter {
  async send(message: EmailMessage): Promise<void> {
    void message;
  }
}

/** Logs only routing metadata; the body can contain invitation tokens. */
export class ConsoleEmailAdapter implements EmailAdapter {
  constructor(private readonly log: ConsoleEmailLog = (line) => console.info(line)) {}

  async send(message: EmailMessage): Promise<void> {
    this.log(`[email] to=${message.to} subject=${message.subject}`);
  }
}

export interface HttpEmailAdapterOptions {
  endpoint: string;
  token?: string;
  from?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Delivers messages to an HTTP endpoint that owns the real provider credentials. */
export class HttpEmailAdapter implements EmailAdapter {
  private readonly endpoint: string;
  private readonly token: string | undefined;
  private readonly from: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpEmailAdapterOptions) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.from = options.from;
    this.timeoutMs = options.timeoutMs ?? EMAIL_HTTP_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<void> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...(this.from ? { from: this.from } : {}), ...message }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error('email_http_delivery_failed:network');
    }
    if (!response.ok) {
      throw new Error(`email_http_delivery_failed:${response.status}`);
    }
  }
}

export function createEmailAdapter(env: EmailAdapterEnvironment = process.env): EmailAdapter {
  const provider = env.EMAIL_PROVIDER ?? 'noop';
  switch (provider) {
    case 'noop':
      return new NoopEmailAdapter();
    case 'console':
      return new ConsoleEmailAdapter();
    case 'http': {
      if (!env.EMAIL_HTTP_ENDPOINT) {
        throw new Error('email_http_endpoint_required');
      }
      return new HttpEmailAdapter({
        endpoint: env.EMAIL_HTTP_ENDPOINT,
        ...(env.EMAIL_HTTP_TOKEN ? { token: env.EMAIL_HTTP_TOKEN } : {}),
        ...(env.EMAIL_FROM ? { from: env.EMAIL_FROM } : {}),
      });
    }
    default:
      throw new Error(`email_provider_unsupported:${provider}`);
  }
}

export interface InvitationEmailInput {
  appName: string;
  organizationName: string;
  role: string;
  inviteUrl: string;
  expiresAt: number | string | Date;
}

export interface RenderedInvitationEmail {
  subject: string;
  text: string;
  html?: string;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function singleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function assertHttpUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('invite_url_invalid');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('invite_url_invalid');
  }
}

function formatExpiry(value: number | string | Date): string {
  const expiresAt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(expiresAt.getTime())) {
    throw new Error('invitation_expires_at_invalid');
  }
  return expiresAt.toUTCString();
}

export function renderInvitationEmail(input: InvitationEmailInput): RenderedInvitationEmail {
  assertHttpUrl(input.inviteUrl);
  const appName = singleLine(input.appName);
  const organizationName = singleLine(input.organizationName);
  const role = singleLine(input.role);
  const expiresAt = formatExpiry(input.expiresAt);
  const subject = `You're invited to ${organizationName} on ${appName}`;
  const text = [
    'Hello,',
    '',
    `You have been invited to join ${organizationName} on ${appName} as ${role}.`,
    '',
    'Accept the invitation:',
    input.inviteUrl,
    '',
    `This invitation expires on ${expiresAt}.`,
    '',
    'If you were not expecting this invitation, you can ignore this email.',
  ].join('\n');
  const html = [
    `<p>You have been invited to join <strong>${escapeHtml(organizationName)}</strong> on ${escapeHtml(appName)} as <strong>${escapeHtml(role)}</strong>.</p>`,
    `<p><a href="${escapeHtml(input.inviteUrl)}">Accept the invitation</a></p>`,
    `<p>This invitation expires on ${escapeHtml(expiresAt)}.</p>`,
  ].join('');

  return { subject, text, html };
}

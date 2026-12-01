import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiTransport } from './api-transport';
import { ApiError, apiRequest } from './api';

vi.mock('./api-transport', () => ({ apiTransport: vi.fn() }));

const transport = vi.mocked(apiTransport);

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('apiRequest timeouts', () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('attaches a default timeout signal to every server-side call', async () => {
    transport.mockResolvedValue(jsonResponse({ data: [] }));

    await apiRequest('/v1/branches', { token: 'session-token' });

    const init = transport.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.signal?.aborted).toBe(false);
  });

  it('maps an expired deadline to a typed 504 instead of a generic 503', async () => {
    transport.mockImplementation(
      (_target, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
    );

    await expect(apiRequest('/v1/orders', { timeoutMs: 5 })).rejects.toMatchObject({
      name: 'ApiError',
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
    });
  });

  it('keeps a transport failure as an unavailable dependency', async () => {
    transport.mockRejectedValue(new Error('ECONNREFUSED'));

    const error = await apiRequest('/v1/context').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  });

  it('treats a caller-provided abort as a cancellation, not a timeout', async () => {
    const controller = new AbortController();
    transport.mockImplementation(
      (_target, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
    );

    const pending = apiRequest('/v1/orders', { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toThrow('aborted');
  });
});

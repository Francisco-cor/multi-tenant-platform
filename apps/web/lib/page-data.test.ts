import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { loadPageData, PAGE_DATA_FORBIDDEN } from './page-data';

const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
);

vi.mock('next/navigation', () => ({ redirect }));

describe('loadPageData', () => {
  it('returns the loaded value on success', async () => {
    await expect(loadPageData(Promise.resolve(['a', 'b']))).resolves.toEqual({
      status: 'ok',
      data: ['a', 'b'],
    });
  });

  it('renders the permission state for a 403 instead of empty data', async () => {
    const result = await loadPageData(
      Promise.reject(new ApiError(403, 'FORBIDDEN', 'Access denied')),
    );
    expect(result).toEqual(PAGE_DATA_FORBIDDEN);
  });

  it('redirects an expired session to the login page', async () => {
    await expect(
      loadPageData(Promise.reject(new ApiError(401, 'UNAUTHORIZED', 'Authentication required'))),
    ).rejects.toThrow('redirect:/login?error=session_expired');
    expect(redirect).toHaveBeenCalledWith('/login?error=session_expired');
  });

  it.each([500, 502, 503, 504, 429])('propagates a %i to the error boundary', async (status) => {
    const failure = new ApiError(status, 'UPSTREAM_ERROR', 'API failed');
    await expect(loadPageData(Promise.reject(failure))).rejects.toBe(failure);
  });

  it('does not swallow a non-ApiError failure', async () => {
    const failure = new Error('boom');
    await expect(loadPageData(Promise.reject(failure))).rejects.toBe(failure);
  });
});

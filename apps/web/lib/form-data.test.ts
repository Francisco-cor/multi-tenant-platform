import { describe, expect, it } from 'vitest';
import {
  BodyTooLargeError,
  exceedsDeclaredLimit,
  MalformedBodyError,
  readFormDataWithLimit,
} from './form-data';

const LIMIT = 64 * 1024;

function multipartRequest(contents = 'hello upload'): Request {
  const form = new FormData();
  form.set('file', new File([contents], 'note.txt', { type: 'text/plain' }));
  return new Request('https://acme.example.test/api/files/upload', { method: 'POST', body: form });
}

describe('bounded multipart parsing', () => {
  it('parses an upload below the ceiling', async () => {
    const form = await readFormDataWithLimit(multipartRequest(), LIMIT);
    const file = form.get('file');
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('note.txt');
  });

  it('rejects a body that exceeds the ceiling while streaming', async () => {
    await expect(
      readFormDataWithLimit(multipartRequest('x'.repeat(2048)), 512),
    ).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it('rejects a malformed multipart payload instead of throwing a parser error', async () => {
    const request = new Request('https://acme.example.test/api/files/upload', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=broken' },
      body: 'this is not multipart',
    });
    await expect(readFormDataWithLimit(request, LIMIT)).rejects.toBeInstanceOf(MalformedBodyError);
  });

  it('rejects a request without a body or content type', async () => {
    await expect(
      readFormDataWithLimit(
        new Request('https://acme.example.test/api/files/upload', { method: 'POST' }),
        LIMIT,
      ),
    ).rejects.toBeInstanceOf(MalformedBodyError);
  });

  it('rejects an oversized declared Content-Length before reading anything', () => {
    expect(exceedsDeclaredLimit(String(LIMIT + 1), LIMIT)).toBe(true);
    expect(exceedsDeclaredLimit(String(LIMIT), LIMIT)).toBe(false);
    expect(exceedsDeclaredLimit(null, LIMIT)).toBe(false);
    expect(exceedsDeclaredLimit('not-a-number', LIMIT)).toBe(false);
  });
});

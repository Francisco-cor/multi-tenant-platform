/**
 * Bounded multipart parsing for the upload route.
 *
 * `request.formData()` buffers the whole body before any size check runs, so a
 * caller could force the web process to allocate gigabytes before the file limit
 * is applied. Read the stream first with a hard ceiling, then hand the bounded
 * bytes to the platform parser.
 */

export class BodyTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`request body exceeds ${limit} bytes`);
    this.name = 'BodyTooLargeError';
  }
}

export class MalformedBodyError extends Error {
  constructor() {
    super('request body is not valid multipart/form-data');
    this.name = 'MalformedBodyError';
  }
}

/** True when a declared Content-Length is already above the accepted ceiling. */
export function exceedsDeclaredLimit(value: string | null, limit: number): boolean {
  if (!value) return false;
  const declared = Number(value);
  return Number.isFinite(declared) && declared > limit;
}

export async function readFormDataWithLimit(request: Request, limit: number): Promise<FormData> {
  if (!request.body) throw new MalformedBodyError();
  const contentType = request.headers.get('content-type');
  if (!contentType) throw new MalformedBodyError();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new BodyTooLargeError(limit);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return await new Response(body, { headers: { 'content-type': contentType } }).formData();
  } catch {
    throw new MalformedBodyError();
  }
}

import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { apiTransport, UpstreamResponseTooLargeError } from './api-transport';

const servers: http.Server[] = [];

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not bind');
  return `http://127.0.0.1:${address.port}/v1/orders`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

describe('apiTransport response cap', () => {
  it('reads a response below the cap', async () => {
    const url = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"data":[]}');
    });

    const upstream = await apiTransport(url, { maxResponseBytes: 1024 });

    expect(upstream.status).toBe(200);
    await expect(upstream.text()).resolves.toBe('{"data":[]}');
  });

  it('rejects an upstream response above the cap instead of buffering it', async () => {
    const url = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('x'.repeat(4096));
    });

    await expect(apiTransport(url, { maxResponseBytes: 512 })).rejects.toBeInstanceOf(
      UpstreamResponseTooLargeError,
    );
  });
});

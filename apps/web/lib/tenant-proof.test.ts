import { describe, expect, it } from 'vitest';
import { signTenantProof, tenantProofPayload, verifyTenantProof } from './tenant-proof';

describe('tenant proof', () => {
  const secret = 'test-tenant-proof-secret-value';

  it('signs a stable slug|host payload', async () => {
    expect(tenantProofPayload('acme', 'acme.app.localhost:3000')).toBe(
      'acme|acme.app.localhost:3000',
    );
    const proof = await signTenantProof(secret, 'acme', 'acme.app.localhost:3000');
    expect(proof).toMatch(/^[0-9a-f]{64}$/u);
    expect(await verifyTenantProof(secret, 'acme', 'acme.app.localhost:3000', proof)).toBe(true);
  });

  it('rejects a proof for another host, slug or secret', async () => {
    const proof = await signTenantProof(secret, 'acme', 'acme.app.localhost:3000');
    expect(await verifyTenantProof(secret, 'contoso', 'acme.app.localhost:3000', proof)).toBe(
      false,
    );
    expect(await verifyTenantProof(secret, 'acme', 'evil.example', proof)).toBe(false);
    expect(
      await verifyTenantProof('another-secret-value', 'acme', 'acme.app.localhost:3000', proof),
    ).toBe(false);
    expect(await verifyTenantProof(secret, 'acme', 'acme.app.localhost:3000', null)).toBe(false);
  });

  it('produces the same proof for the same input and verifies it repeatedly', async () => {
    const first = await signTenantProof(secret, 'acme', 'acme.app.localhost:3000');
    const second = await signTenantProof(secret, 'acme', 'acme.app.localhost:3000');
    expect(second).toBe(first);
    expect(await verifyTenantProof(secret, 'acme', 'acme.app.localhost:3000', first)).toBe(true);
    expect(await verifyTenantProof(secret, 'acme', 'acme.app.localhost:3000', second)).toBe(true);
  });

  it('rejects malformed proofs instead of comparing them as signatures', async () => {
    const host = 'acme.app.localhost:3000';
    for (const malformed of [
      '',
      'abc',
      '0'.repeat(63),
      '0'.repeat(65),
      '0'.repeat(64),
      'F'.repeat(64),
      ' '.repeat(64),
    ]) {
      expect(await verifyTenantProof(secret, 'acme', host, malformed)).toBe(false);
    }
  });
});

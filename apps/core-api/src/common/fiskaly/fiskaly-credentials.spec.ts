import { describe, expect, it } from 'vitest';
import { createEnvFiskalyCredentialResolver } from './fiskaly-credentials.js';

const resolve = createEnvFiskalyCredentialResolver({
  FISKALY_CREDENTIALS_JSON: JSON.stringify({
    'ref-1': { tenantId: 'tenant-a', apiKey: 'key', apiSecret: 'secret' },
    broken: { tenantId: 'tenant-a', apiKey: 'key' },
  }),
});

describe('createEnvFiskalyCredentialResolver', () => {
  it('resolves the entry of the tenant it names', async () => {
    await expect(
      resolve({ tenantId: 'tenant-a', secretRef: 'ref-1' }),
    ).resolves.toEqual({ apiKey: 'key', apiSecret: 'secret' });
  });

  it.each([
    ['another tenant', 'tenant-b', 'ref-1'],
    ['an unknown ref', 'tenant-a', 'ref-2'],
    ['a prototype key', 'tenant-a', '__proto__'],
    ['an incomplete entry', 'tenant-a', 'broken'],
    ['no ref', 'tenant-a', null],
  ])('resolves nothing for %s', async (_name, tenantId, secretRef) => {
    await expect(resolve({ tenantId, secretRef })).resolves.toBeNull();
  });

  it.each([undefined, '', 'not json', 'null'])(
    'resolves nothing when the secret is %o',
    async (raw) => {
      const broken = createEnvFiskalyCredentialResolver({
        FISKALY_CREDENTIALS_JSON: raw,
      });
      await expect(
        broken({ tenantId: 'tenant-a', secretRef: 'ref-1' }),
      ).resolves.toBeNull();
    },
  );
});

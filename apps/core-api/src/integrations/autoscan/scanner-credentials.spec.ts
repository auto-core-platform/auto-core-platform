import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  createScannerCredentials,
  hashScannerCredentials,
  parseScannerUsername,
  verifyScannerCredentials,
} from './scanner-credentials.js';

const pepper = randomBytes(32);
const TENANT = '0b4e7c1e-9f3a-4d2b-8c55-1a2b3c4d5e6f';

describe('scanner credentials', () => {
  it('stores only digests that differ from each other and from the secrets', async () => {
    const credentials = createScannerCredentials(TENANT);
    const digests = await hashScannerCredentials('int-1', credentials, pepper);

    expect(digests.accessKeyHash).not.toBe(digests.tokenHash);
    expect(JSON.stringify(digests)).not.toContain(credentials.accessKey);
    expect(JSON.stringify(digests)).not.toContain(
      credentials.authenticationToken,
    );
  });

  it('accepts the matching pair', async () => {
    const credentials = createScannerCredentials(TENANT);
    const digests = await hashScannerCredentials('int-1', credentials, pepper);

    await expect(
      verifyScannerCredentials('int-1', credentials, digests, pepper),
    ).resolves.toBe(true);
  });

  it('needs both secrets, and a digest does not move to another integration', async () => {
    const credentials = createScannerCredentials(TENANT);
    const other = createScannerCredentials(TENANT);
    const digests = await hashScannerCredentials('int-1', credentials, pepper);

    await expect(
      verifyScannerCredentials(
        'int-1',
        { ...credentials, authenticationToken: other.authenticationToken },
        digests,
        pepper,
      ),
    ).resolves.toBe(false);
    await expect(
      verifyScannerCredentials(
        'int-1',
        { ...credentials, accessKey: other.accessKey },
        digests,
        pepper,
      ),
    ).resolves.toBe(false);
    await expect(
      verifyScannerCredentials('int-2', credentials, digests, pepper),
    ).resolves.toBe(false);
  });

  it('puts the tenant into the username and reads it back', () => {
    const { basicUsername } = createScannerCredentials(TENANT);
    expect(parseScannerUsername(basicUsername)).toBe(TENANT);
    expect(parseScannerUsername('scn_nobody')).toBeUndefined();
    expect(parseScannerUsername(`${basicUsername}x`)).toBeUndefined();
  });

  it('rejects an unknown integration', async () => {
    await expect(
      verifyScannerCredentials(
        '',
        createScannerCredentials(TENANT),
        null,
        pepper,
      ),
    ).resolves.toBe(false);
  });

  it('checks only the access key when no token is presented (GetHealth)', async () => {
    const credentials = createScannerCredentials(TENANT);
    const digests = await hashScannerCredentials('int-1', credentials, pepper);

    await expect(
      verifyScannerCredentials(
        'int-1',
        { accessKey: credentials.accessKey },
        digests,
        pepper,
      ),
    ).resolves.toBe(true);
    await expect(
      verifyScannerCredentials(
        'int-1',
        { accessKey: 'wrong' },
        digests,
        pepper,
      ),
    ).resolves.toBe(false);
    await expect(
      verifyScannerCredentials(
        'int-1',
        { accessKey: credentials.accessKey },
        null,
        pepper,
      ),
    ).resolves.toBe(false);
  });
});

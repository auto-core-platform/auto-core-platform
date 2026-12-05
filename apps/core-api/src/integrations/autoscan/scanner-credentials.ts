import { randomBytes, randomUUID } from 'node:crypto';
import {
  hashApiKeySecret,
  verifyApiKeySecret,
} from '../../public-api/api-keys/api-key-token.js';

/** Digest scheme stored in `ScannerIntegration.hash_version`. Same pepper scheme as ADR-0026 API keys. */
export const SCANNER_HASH_VERSION = 1;

const SCANNER_USERNAME_PREFIX = 'scn_';

const USERNAME_PATTERN =
  /^scn_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_[0-9a-f]{12}$/;

/** Fixed digest compared when the Basic username is unknown, so a miss costs the same as a hit. */
const DECOY_DIGEST = '0'.repeat(64);

export type ScannerCredentials = {
  /** Basic username. Not a secret; it is the lookup handle. */
  basicUsername: string;
  /** Basic password. Shown once, never stored. */
  accessKey: string;
  /** The `AuthenticationToken` guid sent in every autoscan body. Shown once, never stored. */
  authenticationToken: string;
};

/** The tenant a Basic username claims, or undefined when it is not shaped like one of ours. */
export function parseScannerUsername(username: string): string | undefined {
  return USERNAME_PATTERN.exec(username)?.[1];
}

export type ScannerCredentialDigests = {
  accessKeyHash: string;
  tokenHash: string;
  hashVersion: number;
};

/**
 * The Basic username names the tenant it belongs to (`scn_<tenantId>_<random>`), like the id inside an ADR-0026
 * API key token. The tenant id is not a secret and proves nothing: it only scopes the lookup of the integration
 * row, which must then match both secrets. The tenant used afterwards is the matched row's.
 */
export function createScannerCredentials(tenantId: string): ScannerCredentials {
  return {
    basicUsername: `${SCANNER_USERNAME_PREFIX}${tenantId}_${randomBytes(6).toString('hex')}`,
    accessKey: randomBytes(32).toString('hex'),
    authenticationToken: randomUUID(),
  };
}

// The integration id is part of both passwords (with distinct labels), so a digest cannot be replayed onto
// another integration row, and the access key digest never equals the token digest.
const accessKeyLabel = (integrationId: string) =>
  `scanner-key:${integrationId}`;
const tokenLabel = (integrationId: string) => `scanner-token:${integrationId}`;

export async function hashScannerCredentials(
  integrationId: string,
  credentials: Pick<ScannerCredentials, 'accessKey' | 'authenticationToken'>,
  pepper: Buffer,
): Promise<ScannerCredentialDigests> {
  const [accessKeyHash, tokenHash] = await Promise.all([
    hashApiKeySecret(
      accessKeyLabel(integrationId),
      credentials.accessKey,
      pepper,
    ),
    hashApiKeySecret(
      tokenLabel(integrationId),
      credentials.authenticationToken,
      pepper,
    ),
  ]);
  return { accessKeyHash, tokenHash, hashVersion: SCANNER_HASH_VERSION };
}

/**
 * Checks both secrets in constant time. Both checks always run, so the time does not reveal which one failed.
 * With no integration row (`stored` is null) the same work runs against a decoy and the result is false.
 * Without a presented token only the access key is checked: `GetHealth` carries no token (ADR-0044 section 1).
 */
export async function verifyScannerCredentials(
  integrationId: string,
  presented: { accessKey: string; authenticationToken?: string },
  stored: { accessKeyHash: string; tokenHash: string } | null,
  pepper: Buffer,
): Promise<boolean> {
  const [keyOk, tokenOk] = await Promise.all([
    verifyApiKeySecret(
      accessKeyLabel(integrationId),
      presented.accessKey,
      stored?.accessKeyHash ?? DECOY_DIGEST,
      pepper,
    ),
    presented.authenticationToken === undefined
      ? Promise.resolve(true)
      : verifyApiKeySecret(
          tokenLabel(integrationId),
          presented.authenticationToken,
          stored?.tokenHash ?? DECOY_DIGEST,
          pepper,
        ),
  ]);
  return stored !== null && keyOk && tokenOk;
}

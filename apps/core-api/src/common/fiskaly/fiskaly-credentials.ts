/**
 * Server-side secret resolver for fiskaly API keys. A register row stores only an opaque
 * `credentials_secret_ref`; the keys live in `FISKALY_CREDENTIALS_JSON`, mounted from the
 * secret manager: `{"<ref>": {"tenantId": "...", "apiKey": "...", "apiSecret": "..."}}`.
 *
 * The ref is typed in by a tenant admin, so an entry resolves only for the tenant it names,
 * and the ref can never point at any other server secret.
 */
export type FiskalyCredentials = { apiKey: string; apiSecret: string };

export type FiskalyAccountRef = {
  tenantId: string;
  secretRef: string | null;
};

export type FiskalyCredentialResolver = (
  account: FiskalyAccountRef,
) => Promise<FiskalyCredentials | null>;

function readEntry(
  raw: string | undefined,
  secretRef: string,
): Record<string, unknown> | null {
  if (!raw?.trim()) return null;
  try {
    const all = JSON.parse(raw) as Record<string, unknown> | null;
    if (!all || !Object.hasOwn(all, secretRef)) return null;
    return all[secretRef] as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function createEnvFiskalyCredentialResolver(
  env: NodeJS.ProcessEnv = process.env,
): FiskalyCredentialResolver {
  return ({ tenantId, secretRef }) => {
    const entry = secretRef
      ? readEntry(env.FISKALY_CREDENTIALS_JSON, secretRef)
      : null;
    if (
      !entry ||
      entry.tenantId !== tenantId ||
      !nonEmpty(entry.apiKey) ||
      !nonEmpty(entry.apiSecret)
    ) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      apiKey: entry.apiKey,
      apiSecret: entry.apiSecret,
    });
  };
}

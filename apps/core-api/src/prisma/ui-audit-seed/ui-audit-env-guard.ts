const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
]);
const ALLOWED_NODE_ENVS = new Set(['test', 'development']);

/** The database host of a Postgres URL, or null when the URL cannot be parsed. */
function databaseHost(databaseUrl: string): string | null {
  try {
    return new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The UI audit seed writes demo data and installs an in-memory PDF archive, so it must never run
 * against a shared database or in a production-like process (AUT-1277). An unset NODE_ENV counts
 * as `development`, the Nest default for local runs.
 */
export function assertUiAuditSeedAllowed(
  nodeEnv: string | undefined,
  databaseUrl: string | undefined,
): void {
  const env = nodeEnv?.trim() || 'development';
  if (!ALLOWED_NODE_ENVS.has(env)) {
    throw new Error(
      `UI audit seed refused: NODE_ENV=${env} (allowed: test, development).`,
    );
  }
  const host = databaseUrl ? databaseHost(databaseUrl) : null;
  if (host === null || !LOCAL_DB_HOSTS.has(host)) {
    throw new Error(
      'UI audit seed refused: DATABASE_URL must point to a local database (localhost or 127.0.0.1).',
    );
  }
}

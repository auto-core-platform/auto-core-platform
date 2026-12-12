const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
]);
const ALLOWED_NODE_ENVS = new Set(['test', 'development']);

/** The URLs the process may connect with: `DATABASE_URL` and the pooled URL that wins at runtime. */
export type UiAuditSeedDatabaseEnv = {
  DATABASE_URL?: string;
  DATABASE_URL_POOLED?: string;
};

/** True for a parseable URL on a local host without a `host`/`hostaddr` socket override. */
function isLocalDatabaseUrl(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    if (url.searchParams.has('host') || url.searchParams.has('hostaddr')) {
      return false;
    }
    return LOCAL_DB_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * The UI audit seed writes demo data and installs an in-memory PDF archive, so it must never run
 * against a shared database or in a production-like process (AUT-1277). An unset NODE_ENV counts
 * as `development`, the Nest default for local runs. Every URL the app can connect with is checked:
 * `DATABASE_URL` (required) and `DATABASE_URL_POOLED` (when set; the app prefers it).
 */
export function assertUiAuditSeedAllowed(
  nodeEnv: string | undefined,
  databaseEnv: UiAuditSeedDatabaseEnv,
): void {
  const env = nodeEnv?.trim() || 'development';
  if (!ALLOWED_NODE_ENVS.has(env)) {
    throw new Error(
      `UI audit seed refused: NODE_ENV=${env} (allowed: test, development).`,
    );
  }
  const urls = [
    databaseEnv.DATABASE_URL?.trim(),
    databaseEnv.DATABASE_URL_POOLED?.trim(),
  ];
  const [direct, pooled] = urls;
  if (
    !direct ||
    !isLocalDatabaseUrl(direct) ||
    (pooled && !isLocalDatabaseUrl(pooled))
  ) {
    throw new Error(
      'UI audit seed refused: DATABASE_URL and DATABASE_URL_POOLED must point to a local database (localhost, 127.0.0.1, ::1 or host.docker.internal, no host= override).',
    );
  }
}

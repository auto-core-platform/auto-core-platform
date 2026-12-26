/**
 * Guard for scripts that wipe or write demo data (AUT-1277, AUT-4264): they have no route to a shared
 * database. There is deliberately no override flag.
 */
const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'host.docker.internal',
]);
const ALLOWED_NODE_ENVS = new Set(['test', 'development']);

/** The URLs the process may connect with: `DATABASE_URL` and the pooled URL that wins at runtime. */
export type SeedDatabaseEnv = {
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
 * Throws unless the process is non-production and every URL it can connect with is local:
 * `DATABASE_URL` (required) and `DATABASE_URL_POOLED` (when set; the app prefers it). An unset
 * NODE_ENV counts as `development`, the Nest default for local runs.
 */
export function assertLocalSeedTarget(
  label: string,
  nodeEnv: string | undefined,
  databaseEnv: SeedDatabaseEnv,
): void {
  const env = nodeEnv?.trim() || 'development';
  if (!ALLOWED_NODE_ENVS.has(env)) {
    throw new Error(
      `${label} refused: NODE_ENV=${env} (allowed: test, development).`,
    );
  }
  const direct = databaseEnv.DATABASE_URL?.trim();
  const pooled = databaseEnv.DATABASE_URL_POOLED?.trim();
  if (
    !direct ||
    !isLocalDatabaseUrl(direct) ||
    (pooled && !isLocalDatabaseUrl(pooled))
  ) {
    throw new Error(
      `${label} refused: DATABASE_URL and DATABASE_URL_POOLED must point to a local database (localhost, 127.0.0.1, ::1 or host.docker.internal, no host= override).`,
    );
  }
}

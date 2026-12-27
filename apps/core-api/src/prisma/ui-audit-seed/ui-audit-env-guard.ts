import {
  assertLocalSeedTarget,
  type SeedDatabaseEnv,
} from '../fixtures/destructive-seed-guard.js';

export type UiAuditSeedDatabaseEnv = SeedDatabaseEnv;

/**
 * The UI audit seed writes demo data and installs an in-memory PDF archive, so it must never run
 * against a shared database or in a production-like process (AUT-1277).
 */
export function assertUiAuditSeedAllowed(
  nodeEnv: string | undefined,
  databaseEnv: UiAuditSeedDatabaseEnv,
): void {
  assertLocalSeedTarget('UI audit seed', nodeEnv, databaseEnv);
}

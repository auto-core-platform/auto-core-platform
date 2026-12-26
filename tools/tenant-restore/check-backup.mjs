#!/usr/bin/env node
/**
 * AUT-4264: proves that a restore point is usable. Point it at a fresh Neon point-in-time branch (never at
 * the live database). It reads only, prints one JSON line and exits 1 on failure; with --project the line is
 * also written to Cloud Logging, where the "Backup check failed or missing" alert watches it.
 *
 *   node tools/tenant-restore/check-backup.mjs <branch_url> --max-age-minutes <rpo> [--project <gcp_project>]
 */
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const CHECK_SQL = `SELECT (SELECT count(*) FROM tenants) || ' ' || coalesce((SELECT floor(extract(epoch FROM ((now() AT TIME ZONE 'UTC') - max(occurred_at))) / 60) FROM audit_logs)::text, 'none')`;

/** `output` is the line of CHECK_SQL: tenant count and age of the newest audit row in minutes. */
export function evaluateBackup(output, maxAgeMinutes) {
  const [tenants, age] = output.trim().split(' ').map(Number);
  const ok = tenants > 0 && Number.isFinite(age) && age <= maxAgeMinutes;
  return {
    type: 'backup_check',
    status: ok ? 'ok' : 'failed',
    tenants: tenants || 0,
    newestWriteAgeMinutes: Number.isFinite(age) ? age : null,
    maxAgeMinutes,
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'max-age-minutes': { type: 'string' }, project: { type: 'string' } },
  });
  const [databaseUrl] = positionals;
  const maxAgeMinutes = Number(values['max-age-minutes']);
  if (!databaseUrl || !(maxAgeMinutes > 0)) {
    process.stderr.write('Usage: check-backup.mjs <database_url> --max-age-minutes <n> [--project <id>]\n');
    process.exit(2);
  }
  const query = spawnSync('psql', [databaseUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', CHECK_SQL], {
    encoding: 'utf8',
  });
  const result = evaluateBackup(query.status === 0 ? query.stdout : '', maxAgeMinutes);
  const line = JSON.stringify(result);
  process.stdout.write(`${line}\n`);
  if (values.project) {
    const severity = result.status === 'ok' ? 'INFO' : 'ERROR';
    const write = spawnSync(
      'gcloud',
      ['logging', 'write', 'acp-backup-check', line, '--payload-type=json', `--severity=${severity}`, `--project=${values.project}`],
      { stdio: 'inherit' },
    );
    if (write.status !== 0) process.exit(1);
  }
  process.exitCode = result.status === 'ok' ? 0 : 1;
}

if (process.argv[1] === import.meta.filename) main();

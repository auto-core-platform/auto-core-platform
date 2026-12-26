/**
 * AUT-4264: a deployment whose migration fails half way, and its recovery, on a throwaway database. The
 * real migrations are applied first; the broken one is added to a copy of them.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const APP = fileURLToPath(new URL('..', import.meta.url));
const BROKEN = '29991231000000_aut4264_broken';
const database = `aut4264_deploy_${randomUUID().replaceAll('-', '')}`;

function urlFor(name: string): string {
  const url = new URL(process.env.DATABASE_URL ?? '');
  url.pathname = `/${name}`;
  return url.toString();
}

async function sql(name: string, statement: string): Promise<unknown[]> {
  const client = new Client({ connectionString: urlFor(name) });
  await client.connect();
  try {
    return (await client.query(statement)).rows as unknown[];
  } finally {
    await client.end();
  }
}

describe('AUT-4264 failed deployment and recovery (e2e)', () => {
  let workDir: string;
  let config: string;

  /** The command Cloud Build runs, or `prisma migrate resolve`, against the throwaway database. */
  function run(command: string, args: string[]) {
    const result = spawnSync('npx', [command, ...args], {
      cwd: APP,
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_URL: urlFor(database),
        AUT4264_MIGRATIONS: path.join(workDir, 'migrations'),
      },
    });
    return { code: result.status, output: `${result.stdout}${result.stderr}` };
  }

  const deploy = () => run('prisma', ['migrate', 'deploy', '--config', config]);

  beforeAll(async () => {
    // Inside the app, so the config resolves `prisma/config`.
    workDir = mkdtempSync(path.join(APP, '.aut4264-'));
    cpSync(
      path.join(APP, 'prisma/migrations'),
      path.join(workDir, 'migrations'),
      { recursive: true },
    );
    config = path.join(workDir, 'prisma.config.ts');
    writeFileSync(
      config,
      `import { defineConfig } from 'prisma/config';
export default defineConfig({
  schema: '../prisma/schema.prisma',
  migrations: { path: process.env.AUT4264_MIGRATIONS },
  datasource: { url: process.env.DATABASE_URL },
});
`,
    );
    await sql('postgres', `CREATE DATABASE ${database}`);
  });

  afterAll(async () => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
    await sql('postgres', `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  });

  it('stops the redeploy with P3009 until the failed migration is resolved', async () => {
    expect(deploy().code).toBe(0);

    const broken = path.join(workDir, 'migrations', BROKEN);
    mkdirSync(broken);
    writeFileSync(
      path.join(broken, 'migration.sql'),
      'CREATE TABLE aut4264_half (id int);\nSELECT aut4264_missing();\n',
    );
    expect(deploy().code).not.toBe(0);

    const again = deploy();
    expect(again.code).not.toBe(0);
    expect(again.output).toContain('P3009');

    const resolved = run('prisma', [
      'migrate',
      'resolve',
      '--rolled-back',
      BROKEN,
      '--config',
      config,
    ]);
    expect(resolved.code).toBe(0);
    // What the failed migration left behind is removed by hand, then the corrected one goes out.
    await sql(database, 'DROP TABLE IF EXISTS aut4264_half');
    writeFileSync(
      path.join(broken, 'migration.sql'),
      'CREATE TABLE aut4264_half (id int);\n',
    );

    expect(deploy().code).toBe(0);
    await expect(
      sql(database, 'SELECT count(*)::int AS rows FROM aut4264_half'),
    ).resolves.toEqual([{ rows: 0 }]);
  }, 600_000);
});

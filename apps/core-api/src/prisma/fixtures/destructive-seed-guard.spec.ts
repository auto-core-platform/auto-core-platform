import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertLocalSeedTarget } from './destructive-seed-guard.js';

const LOCAL = 'postgresql://postgres:postgres@localhost:5432/acp';
const LIVE = 'postgresql://app:secret@ep-live.eu-central-1.aws.neon.tech/acp';

describe('assertLocalSeedTarget', () => {
  it('allows a local database in development and test', () => {
    for (const nodeEnv of [undefined, 'development', 'test']) {
      expect(() =>
        assertLocalSeedTarget('Demo seed', nodeEnv, { DATABASE_URL: LOCAL }),
      ).not.toThrow();
    }
  });

  it.each([
    ['a shared host', 'development', { DATABASE_URL: LIVE }],
    [
      'a shared pooled URL behind a local direct URL',
      'development',
      { DATABASE_URL: LOCAL, DATABASE_URL_POOLED: LIVE },
    ],
    [
      'a host= override',
      'test',
      { DATABASE_URL: `${LOCAL}?host=db.internal` },
    ],
    ['no URL', 'development', {}],
    ['a production process', 'production', { DATABASE_URL: LOCAL }],
  ])('refuses %s', (_name, nodeEnv, databaseEnv) => {
    expect(() =>
      assertLocalSeedTarget('Demo seed', nodeEnv, databaseEnv),
    ).toThrow(/Demo seed refused/);
  });

  it('stops `prisma db seed` before it wipes a shared database', () => {
    const root = path.resolve(import.meta.dirname, '../../..');
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'prisma/seed.ts'],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'development',
          DATABASE_URL: LIVE,
          DATABASE_URL_POOLED: '',
        },
      },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Demo seed (wipes all tenants) refused');
  });
});

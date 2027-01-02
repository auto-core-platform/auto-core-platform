import { describe, expect, it } from 'vitest';
import { assertUiAuditSeedAllowed } from './ui-audit-env-guard.js';

describe('assertUiAuditSeedAllowed', () => {
  const local = 'postgresql://app:pw@localhost:5432/auto_core';

  it.each(['test', 'development', undefined, ''])(
    'allows NODE_ENV=%o with a local database',
    (nodeEnv) => {
      expect(() =>
        assertUiAuditSeedAllowed(nodeEnv, { DATABASE_URL: local }),
      ).not.toThrow();
    },
  );

  it.each([
    'postgresql://app:pw@127.0.0.1:5432/db',
    'postgresql://app:pw@[::1]:5432/db',
    'postgresql://app:pw@host.docker.internal:5432/db',
  ])('allows the local database %s', (url) => {
    expect(() =>
      assertUiAuditSeedAllowed('development', { DATABASE_URL: url }),
    ).not.toThrow();
  });

  it.each([
    'postgresql://app:pw@db.example.com:5432/db',
    'postgresql://app:pw@10.0.0.5:5432/db',
    'postgresql://app:pw@localhost.example.com:5432/db',
    'postgresql://app:pw@/db?host=/cloudsql/project:region:instance',
    'not a url',
    '',
    undefined,
  ])('refuses the non-local or missing database %o', (url) => {
    expect(() =>
      assertUiAuditSeedAllowed('development', { DATABASE_URL: url }),
    ).toThrow(/local database/);
  });

  it.each([
    {
      name: 'local direct URL and remote pooled URL',
      env: {
        DATABASE_URL: local,
        DATABASE_URL_POOLED: 'postgresql://app:pw@db.example.com:5432/db',
      },
    },
    {
      name: 'localhost URL with a ?host= socket override',
      env: {
        DATABASE_URL:
          'postgresql://app:pw@localhost/db?host=/cloudsql/project:region:instance',
      },
    },
    {
      name: 'localhost URL with ?hostaddr=',
      env: { DATABASE_URL: `${local}?hostaddr=10.0.0.5` },
    },
    { name: 'only a pooled URL', env: { DATABASE_URL_POOLED: local } },
  ])('refuses $name', ({ env }) => {
    expect(() => assertUiAuditSeedAllowed('development', env)).toThrow(
      /local database/,
    );
  });

  it('allows a local direct and a local pooled URL', () => {
    expect(() =>
      assertUiAuditSeedAllowed('development', {
        DATABASE_URL: local,
        DATABASE_URL_POOLED: 'postgresql://app:pw@127.0.0.1:6432/db',
      }),
    ).not.toThrow();
  });

  it.each(['production', 'staging'])('refuses NODE_ENV=%s', (nodeEnv) => {
    expect(() =>
      assertUiAuditSeedAllowed(nodeEnv, { DATABASE_URL: local }),
    ).toThrow(/NODE_ENV/);
  });
});

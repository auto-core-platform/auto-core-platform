import { assertUiAuditSeedAllowed } from './ui-audit-env-guard.js';

describe('assertUiAuditSeedAllowed', () => {
  const local = 'postgresql://app:pw@localhost:5432/auto_core';

  it.each(['test', 'development', undefined, ''])(
    'allows NODE_ENV=%p with a local database',
    (nodeEnv) => {
      expect(() => assertUiAuditSeedAllowed(nodeEnv, local)).not.toThrow();
    },
  );

  it.each([
    'postgresql://app:pw@127.0.0.1:5432/db',
    'postgresql://app:pw@[::1]:5432/db',
    'postgresql://app:pw@host.docker.internal:5432/db',
  ])('allows the local database %s', (url) => {
    expect(() => assertUiAuditSeedAllowed('development', url)).not.toThrow();
  });

  it.each([
    'postgresql://app:pw@db.example.com:5432/db',
    'postgresql://app:pw@10.0.0.5:5432/db',
    'postgresql://app:pw@localhost.example.com:5432/db',
    'postgresql://app:pw@/db?host=/cloudsql/project:region:instance',
    'not a url',
    '',
    undefined,
  ])('refuses the non-local or missing database %p', (url) => {
    expect(() => assertUiAuditSeedAllowed('development', url)).toThrow(
      /local database/,
    );
  });

  it.each(['production', 'staging'])('refuses NODE_ENV=%s', (nodeEnv) => {
    expect(() => assertUiAuditSeedAllowed(nodeEnv, local)).toThrow(/NODE_ENV/);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { claimsDefaultSite } from './site-default-mark.js';

function transaction(existing: { id: string } | null) {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn().mockImplementation(() => {
      calls.push('lock');
      return Promise.resolve(1);
    }),
    site: {
      findFirst: vi.fn().mockImplementation(() => {
        calls.push('read');
        return Promise.resolve(existing);
      }),
    },
  };
  return { tx, calls };
}

describe('claimsDefaultSite (AUT-4345)', () => {
  it('locks the tenant before reading and marks the first site', async () => {
    const { tx, calls } = transaction(null);

    await expect(claimsDefaultSite(tx as never, 'tenant-1')).resolves.toBe(
      true,
    );
    expect(calls).toEqual(['lock', 'read']);
  });

  it('does not mark a further site', async () => {
    const { tx } = transaction({ id: 'site-1' });

    await expect(claimsDefaultSite(tx as never, 'tenant-1')).resolves.toBe(
      false,
    );
  });
});

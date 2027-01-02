import { describe, expect, it, vi } from 'vitest';
import { loadBankIgnoreInfo } from './bank-ignore-info.js';

type Db = Parameters<typeof loadBankIgnoreInfo>[0];

function fakeDb(
  events: Array<{
    entity_id: string;
    actor_email: string | null;
    actor_user_id: string | null;
  }>,
  users: Array<{
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  }>,
) {
  const userFindMany = vi.fn().mockResolvedValue(users);
  const db = {
    auditLog: {
      findMany: vi.fn().mockResolvedValue(
        events.map((event) => ({
          ...event,
          occurred_at: new Date('2026-12-09T09:00:00Z'),
          after: { reason: 'Private Einzahlung' },
        })),
      ),
    },
    user: { findMany: userFindMany },
  } as unknown as Db;
  return { db, userFindMany };
}

describe('loadBankIgnoreInfo actor display name', () => {
  it('shows the name of a named actor and the e-mail of an unnamed one, with one user query', async () => {
    const { db, userFindMany } = fakeDb(
      [
        { entity_id: 'tx-1', actor_email: 'thomas@x.at', actor_user_id: 'u1' },
        { entity_id: 'tx-2', actor_email: 'invited@x.at', actor_user_id: 'u2' },
      ],
      [
        {
          id: 'u1',
          firstName: 'Thomas',
          lastName: 'Brunner',
          email: 'thomas@x.at',
        },
        { id: 'u2', firstName: null, lastName: null, email: 'invited@x.at' },
      ],
    );
    const info = await loadBankIgnoreInfo(db, 'tenant-1', ['tx-1', 'tx-2']);
    expect(info.get('tx-1')?.by).toBe('Thomas Brunner');
    expect(info.get('tx-2')?.by).toBe('invited@x.at');
    expect(userFindMany).toHaveBeenCalledTimes(1);
  });

  it('falls back to the audit e-mail when the actor user is gone or missing', async () => {
    const { db, userFindMany } = fakeDb(
      [
        { entity_id: 'tx-1', actor_email: 'gone@x.at', actor_user_id: 'u9' },
        { entity_id: 'tx-2', actor_email: null, actor_user_id: null },
      ],
      [],
    );
    const info = await loadBankIgnoreInfo(db, 'tenant-1', ['tx-1', 'tx-2']);
    expect(info.get('tx-1')?.by).toBe('gone@x.at');
    expect(info.get('tx-2')?.by).toBeNull();
    expect(userFindMany).toHaveBeenCalledTimes(1);
  });
});

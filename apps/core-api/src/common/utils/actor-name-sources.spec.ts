import { describe, expect, it } from 'vitest';
import {
  actorLabel,
  resolveAuditActors,
} from '../../audit/audit-actor.resolver.js';
import { loadCreatorNames } from '../../finance/accounting-export/accounting-export-run-view.js';
import { buildStockTransferHistory } from '../../stock-transfer/stock-transfer-history.mapper.js';
import { listReceiptDocuments } from '../../purchase/purchase-receipt-document.helpers.js';
import { resolveActorLabel } from './actor-label.js';

/** AUT-2558: whatever the stored user looks like, no visible name field ever holds an e-mail address. */
const TENANT = 'tenant-1';
const EMAIL = 'qa-admin@local.test';

type StoredUser = {
  firstName: string | null;
  lastName: string | null;
  employeeName: string | null;
};

const USERS: Record<string, StoredUser> = {
  employee: { firstName: 'A', lastName: 'B', employeeName: 'Employee Name' },
  'first and last name': {
    firstName: 'Anna',
    lastName: 'Huber',
    employeeName: null,
  },
  'no name at all': { firstName: null, lastName: null, employeeName: null },
  'blank names': { firstName: ' ', lastName: '', employeeName: ' ' },
};

const storedUser = (user: StoredUser) => ({
  id: 'u1',
  firebaseUid: 'uid-1',
  email: EMAIL,
  firstName: user.firstName,
  lastName: user.lastName,
  employees: user.employeeName
    ? [{ tenant_id: TENANT, name: user.employeeName }]
    : [],
});

const SOURCES: Record<string, (user: StoredUser) => Promise<unknown>> = {
  resolveActorLabel: async (user) =>
    resolveActorLabel(storedUser(user), TENANT),
  'audit actor (record history, audit list)': async (user) => {
    const prisma = {
      tenantMember: {
        findMany: () => Promise.resolve([{ user: storedUser(user) }]),
      },
    };
    const actors = await resolveAuditActors(prisma as never, TENANT, ['uid-1']);
    return actorLabel(actors.get('uid-1'));
  },
  'accounting export history (Exportlauf-Verlauf)': async (user) => {
    const prisma = {
      tenantMember: {
        findMany: () => Promise.resolve([{ user: storedUser(user) }]),
      },
    };
    const names = await loadCreatorNames(prisma as never, TENANT, [
      { created_by_user_id: 'u1' },
    ]);
    return names.get('u1');
  },
  'goods receipts (Wareneingang)': async (user) => {
    const prisma = {
      purchaseOrder: {
        findFirst: () =>
          Promise.resolve({ id: 'po-1', status: 'SENT', items: [] }),
      },
      purchaseReceipt: {
        findMany: () =>
          Promise.resolve([
            {
              id: 'r1',
              delivery_note_number: null,
              received_on: new Date('2026-12-01T00:00:00Z'),
              note: null,
              createdAt: new Date('2026-12-01T09:00:00Z'),
              lines: [],
              received_by_user: storedUser(user),
            },
          ]),
      },
    };
    const receipts = await listReceiptDocuments(
      prisma as never,
      TENANT,
      's1',
      'po-1',
    );
    return receipts[0].received_by?.name;
  },
  'transfer history (Umlagerung)': async (user) => {
    const events = buildStockTransferHistory({
      tenantId: TENANT,
      includeSourceBin: true,
      transfer: {
        createdAt: new Date('2026-12-01T08:00:00Z'),
        status: 'REQUESTED',
        from_site_id: 'a',
        to_site_id: 'b',
        requested_by_user_id: 'u1',
        approved_by_user_id: null,
        shipped_by_user_id: null,
        reject_reason: null,
        cancel_reason: null,
      },
      audit: [],
      ledger: [],
      returns: [],
      usersById: new Map([['u1', storedUser(user)]]),
    });
    return events[0].actorName;
  },
};

describe('no e-mail in any name source (AUT-2558)', () => {
  describe.each(Object.keys(SOURCES))('%s', (source) => {
    it.each(Object.keys(USERS))(
      'user with %s: label is a name or null, never an address',
      async (kind) => {
        const label = await SOURCES[source](USERS[kind]);
        expect(
          label === null || label === undefined || typeof label === 'string',
        ).toBe(true);
        expect(typeof label === 'string' ? label : '').not.toContain('@');
        if (kind === 'no name at all' || kind === 'blank names') {
          expect(label ?? null).toBeNull();
        }
      },
    );
  });
});

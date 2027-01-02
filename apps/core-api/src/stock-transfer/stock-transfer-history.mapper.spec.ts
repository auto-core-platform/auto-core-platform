import { describe, expect, it } from 'vitest';
import {
  buildStockTransferHistory,
  type HistoryLedgerRow,
  type HistoryTransfer,
  type HistoryUser,
} from './stock-transfer-history.mapper.js';

const anna: HistoryUser = {
  id: 'u-anna',
  firstName: 'Anna',
  lastName: 'Huber',
};
const ben: HistoryUser = {
  id: 'u-ben',
  firstName: null,
  lastName: null,
};
const usersById = new Map([anna, ben].map((u) => [u.id, u]));

const transfer: HistoryTransfer = {
  createdAt: new Date('2026-12-01T08:00:00Z'),
  status: 'SHIPPED',
  from_site_id: 'wien',
  to_site_id: 'graz',
  requested_by_user_id: 'u-ben',
  approved_by_user_id: 'u-anna',
  shipped_by_user_id: 'u-anna',
  reject_reason: null,
  cancel_reason: null,
};

function ledger(
  id: string,
  at: string,
  type: string,
  site: string,
  qty: string,
  user: string,
  locationType = 'bin',
): HistoryLedgerRow {
  return {
    id,
    createdAt: new Date(at),
    type,
    site_id: site,
    quantity: { toString: () => qty },
    created_by_user_id: user,
    item: { sku: 'OF-1', name: 'Oil Filter' },
    location: { type: locationType },
  };
}

describe('buildStockTransferHistory', () => {
  it('lists every step with name and time, partial receipts and returns one by one', () => {
    const events = buildStockTransferHistory({
      tenantId: 'tenant-1',
      includeSourceBin: true,
      transfer,
      audit: [
        {
          id: 'a1',
          occurred_at: new Date('2026-12-01T09:00:00Z'),
          actor_user_id: 'u-anna',
          before: { status: 'REQUESTED' },
          after: { status: 'APPROVED' },
        },
      ],
      ledger: [
        ledger(
          'l1',
          '2026-12-01T10:00:00Z',
          'TRANSFER_OUT',
          'wien',
          '-5',
          'u-anna',
        ),
        ledger(
          'l2',
          '2026-12-01T10:00:00Z',
          'TRANSFER_IN',
          'wien',
          '5',
          'u-anna',
          'in_transit',
        ),
        ledger(
          'l3',
          '2026-12-02T10:00:00Z',
          'TRANSFER_IN',
          'graz',
          '2',
          'u-ben',
        ),
        ledger(
          'l4',
          '2026-12-03T10:00:00Z',
          'TRANSFER_IN',
          'graz',
          '1',
          'u-ben',
        ),
        ledger(
          'l5',
          '2026-12-04T10:00:00Z',
          'TRANSFER_IN',
          'wien',
          '2',
          'u-anna',
        ),
      ],
      returns: [],
      usersById,
    });
    expect(
      events.map((e) => [e.kind, e.actorName, e.occurredAt?.toISOString()]),
    ).toEqual([
      ['REQUESTED', null, '2026-12-01T08:00:00.000Z'],
      ['APPROVED', 'Anna Huber', '2026-12-01T09:00:00.000Z'],
      ['SHIPPED', 'Anna Huber', '2026-12-01T10:00:00.000Z'],
      ['RECEIVED', null, '2026-12-02T10:00:00.000Z'],
      ['RECEIVED', null, '2026-12-03T10:00:00.000Z'],
      ['RETURNED', 'Anna Huber', '2026-12-04T10:00:00.000Z'],
    ]);
    expect(events[3].lines).toEqual([
      { sku: 'OF-1', name: 'Oil Filter', quantity: '2', binCode: null },
    ]);
    expect(JSON.stringify(events)).not.toContain('u-anna');
  });

  it('shows the announcement and a blocked acceptance as own steps with their own actor (AUT-3543)', () => {
    const events = buildStockTransferHistory({
      tenantId: 'tenant-1',
      transfer,
      includeSourceBin: true,
      audit: [],
      ledger: [
        ledger(
          'l1',
          '2026-12-04T10:00:00Z',
          'TRANSFER_IN',
          'wien',
          '2',
          'u-ben',
          'blocked',
        ),
      ],
      returns: [
        {
          id: 'c1',
          createdAt: new Date('2026-12-03T10:00:00Z'),
          actor_user_id: 'u-anna',
          history_lines: [{ sku: 'OF-1', name: 'Oil Filter', quantity: '2' }],
        },
        // A return from before the announcement existed: only its ledger rows count.
        {
          id: 'c0',
          createdAt: new Date('2026-12-02T10:00:00Z'),
          actor_user_id: null,
          history_lines: null,
        },
      ],
      usersById,
    });
    expect(
      events
        .filter((e) => e.kind.startsWith('RETURN'))
        .map((e) => [e.kind, e.actorName, e.lines[0]?.quantity]),
    ).toEqual([
      ['RETURN_ANNOUNCED', 'Anna Huber', '2'],
      ['RETURN_BLOCKED', null, '2'],
    ]);
  });

  it('keeps legacy steps without time and shows reject reason', () => {
    const events = buildStockTransferHistory({
      tenantId: 'tenant-1',
      includeSourceBin: true,
      transfer: {
        ...transfer,
        status: 'REJECTED',
        shipped_by_user_id: null,
        reject_reason: 'Kein Bedarf',
      },
      audit: [],
      ledger: [],
      returns: [],
      usersById,
    });
    expect(
      events.map((e) => [e.kind, e.actorName, e.occurredAt, e.reason]),
    ).toEqual([
      ['REQUESTED', null, transfer.createdAt, null],
      ['APPROVED', 'Anna Huber', null, null],
      ['REJECTED', null, null, 'Kein Bedarf'],
    ]);
  });

  it('shows only the requested step for a fresh transfer', () => {
    const events = buildStockTransferHistory({
      tenantId: 'tenant-1',
      includeSourceBin: true,
      transfer: {
        ...transfer,
        status: 'REQUESTED',
        approved_by_user_id: null,
        shipped_by_user_id: null,
      },
      audit: [],
      ledger: [],
      returns: [],
      usersById,
    });
    expect(events.map((e) => e.kind)).toEqual(['REQUESTED']);
  });
});

describe('buildStockTransferHistory name fallbacks (AUT-1681)', () => {
  it('uses the stored user when a receipt row or an audit email has no match', () => {
    const events = buildStockTransferHistory({
      tenantId: 'tenant-1',
      includeSourceBin: true,
      transfer: { ...transfer, received_by_user_id: 'u-ben' },
      audit: [
        {
          id: 'a1',
          occurred_at: new Date('2026-12-01T09:00:00Z'),
          actor_user_id: null,
          before: { status: 'REQUESTED' },
          after: { status: 'APPROVED' },
        },
      ],
      ledger: [
        {
          ...ledger(
            'l3',
            '2026-12-02T10:00:00Z',
            'TRANSFER_IN',
            'graz',
            '2',
            'u-ben',
          ),
          created_by_user_id: null,
        },
      ],
      returns: [],
      usersById,
    });
    expect(events.find((e) => e.kind === 'APPROVED')?.actorName).toBe(
      'Anna Huber',
    );
    expect(events.find((e) => e.kind === 'RECEIVED')?.actorName).toBe(null);
  });
});

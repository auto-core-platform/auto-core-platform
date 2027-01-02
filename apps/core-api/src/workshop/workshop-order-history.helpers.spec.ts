import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { loadOrderHistory } from './workshop-order-history.helpers.js';

type Row = Record<string, unknown>;

const at = new Date('2026-03-01T11:26:00.000Z');

function row(id: string, diff: unknown, extra: Row = {}): Row {
  return {
    id,
    action: 'UPDATE',
    occurred_at: at,
    actor_user_id: 'u1',
    actor_type: 'USER',
    request_id: `req-${id}`,
    diff,
    ...extra,
  };
}

function setup(options: {
  updates?: Row[];
  created?: Row[];
  order?: object | null;
}) {
  const findOrder = jest.fn((_args: unknown) =>
    Promise.resolve(options.order === undefined ? { id: 'o1' } : options.order),
  );
  const findRows = jest.fn((args: { where: { action: string } }) =>
    Promise.resolve(
      args.where.action === 'CREATE'
        ? (options.created ?? [])
        : (options.updates ?? []),
    ),
  );
  const findEmployees = jest.fn(() =>
    Promise.resolve([{ id: 'e1', name: 'Eva Berger' }]),
  );
  const services = {
    prisma: {
      workshopOrder: { findFirst: findOrder },
      auditLog: { findMany: findRows },
      employee: { findMany: findEmployees },
      tenantMember: {
        findMany: jest.fn(() =>
          Promise.resolve([
            {
              user: {
                id: 'u1',
                firebaseUid: null,
                email: 'lukas@example.com',
                firstName: 'Lukas',
                lastName: 'Hofer',
                employees: [],
              },
            },
          ]),
        ),
      },
    },
    tenantContext: { getTenantId: () => Promise.resolve('t1') },
    siteContext: { getSiteId: () => Promise.resolve('s1') },
  } as unknown as Parameters<typeof loadOrderHistory>[0];
  return { services, findOrder, findRows, findEmployees };
}

describe('loadOrderHistory (AUT-4037)', () => {
  it('lists changes with person, old and new value, and the creation last', async () => {
    const { services } = setup({
      updates: [
        row('a', {
          pickup_promised_at: {
            before: '2026-03-01T15:00:00.000Z',
            after: '2026-03-02T16:00:00.000Z',
          },
          mechanic_id: { before: null, after: 'e1' },
        }),
      ],
      created: [row('c', null, { action: 'CREATE' })],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data).toEqual([
      {
        id: 'a',
        occurredAt: at.toISOString(),
        kind: 'CHANGED',
        actorName: 'Lukas Hofer',
        bySystem: false,
        changes: [
          {
            field: 'pickupTime',
            before: '2026-03-01T15:00:00.000Z',
            after: '2026-03-02T16:00:00.000Z',
          },
          { field: 'mechanic', before: null, after: 'Eva Berger' },
        ],
      },
      {
        id: 'c',
        occurredAt: at.toISOString(),
        kind: 'CREATED',
        actorName: 'Lukas Hofer',
        bySystem: false,
        changes: [],
      },
    ]);
  });

  it('lists start and end of a moved appointment with old and new value', async () => {
    const start = {
      before: '2026-03-02T07:00:00.000Z',
      after: '2026-03-03T09:00:00.000Z',
    };
    const end = {
      before: '2026-03-02T08:00:00.000Z',
      after: '2026-03-03T11:00:00.000Z',
    };
    const { services } = setup({
      updates: [row('a', { scheduled_start_at: start, scheduled_end_at: end })],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data[0]?.changes).toEqual([
      { field: 'appointmentStart', ...start },
      { field: 'appointmentEnd', ...end },
    ]);
  });

  it('names the service adviser like the mechanic (AUT-4906)', async () => {
    const { services } = setup({
      updates: [
        row('a', { service_advisor_id: { before: 'gone', after: 'e1' } }),
        row('b', { service_advisor_id: { before: 'e1', after: null } }),
      ],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data.flatMap((entry) => entry.changes)).toEqual([
      { field: 'serviceAdvisor', before: '', after: 'Eva Berger' },
      { field: 'serviceAdvisor', before: 'Eva Berger', after: null },
    ]);
  });

  it('keeps a deleted mechanic apart from no mechanic', async () => {
    const { services } = setup({
      updates: [
        row('a', { mechanic_id: { before: 'gone', after: 'e1' } }),
        row('b', { mechanic_id: { before: null, after: 'gone' } }),
        row('c', { mechanic_id: { before: 'gone', after: null } }),
      ],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data.flatMap((entry) => entry.changes)).toEqual([
      { field: 'mechanic', before: '', after: 'Eva Berger' },
      { field: 'mechanic', before: null, after: '' },
      { field: 'mechanic', before: '', after: null },
    ]);
  });

  it('keeps billing and personal columns of an audit row on the server', async () => {
    const { services } = setup({
      updates: [
        row('a', {
          status: { before: 'COMPLETED', after: 'INVOICED' },
          bill_to_customer_id: { before: null, after: 'payer-1' },
          callback_phone: { before: null, after: '+43 660 1234567' },
          approval_limit_cents: { before: null, after: 50000 },
        }),
        row('b', { notes: { before: null, after: 'private' } }),
      ],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data.map((entry) => entry.id)).toEqual(['a']);
    expect(data[0]?.changes).toEqual([
      { field: 'status', before: 'COMPLETED', after: 'INVOICED' },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/payer-1|660|50000|example\.com/);
  });

  it('lists a change that one request logged twice only once', async () => {
    const handover = {
      vehicle_handed_over_at: { before: null, after: '2026-03-01T11:26:00Z' },
    };
    const { services } = setup({
      updates: [
        row('a', handover, { request_id: 'same' }),
        row('b', handover, { request_id: 'same' }),
      ],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data.map((entry) => entry.id)).toEqual(['a']);
  });

  it('marks a change no person made and reads no employees without a mechanic change', async () => {
    const { services, findEmployees } = setup({
      updates: [
        row(
          'a',
          { status: { before: 'SCHEDULED', after: 'CANCELLED' } },
          { actor_user_id: null, actor_type: 'SYSTEM', request_id: null },
        ),
      ],
    });

    const { data } = await loadOrderHistory(services, 'o1');

    expect(data[0]).toMatchObject({ actorName: null, bySystem: true });
    expect(findEmployees).not.toHaveBeenCalled();
  });

  it('is empty for an order without audit rows', async () => {
    const { services } = setup({});

    await expect(loadOrderHistory(services, 'o1')).resolves.toEqual({
      data: [],
    });
  });

  it('scopes order and audit rows to tenant and site, and answers 404 elsewhere', async () => {
    const found = setup({});
    await loadOrderHistory(found.services, 'o1');
    expect(found.findOrder).toHaveBeenCalledWith({
      where: { id: 'o1', tenant_id: 't1', site_id: 's1' },
      select: {
        id: true,
        repair_order_waived_at: true,
        repair_order_waiver_reason: true,
      },
    });
    for (const [args] of found.findRows.mock.calls) {
      expect(args.where).toMatchObject({ tenant_id: 't1', entity_id: 'o1' });
    }

    const missing = setup({ order: null });
    await expect(loadOrderHistory(missing.services, 'o1')).rejects.toThrow(
      NotFoundException,
    );
    expect(missing.findRows).not.toHaveBeenCalled();
  });
});

describe('loadOrderHistory: repair order (AUT-4909)', () => {
  const waivedAt = at.toISOString();
  const waiver = row('w', {
    repair_order_waived_at: { before: null, after: waivedAt },
  });

  const changes = async (order: object) => {
    const { services } = setup({ updates: [waiver], order });
    return (await loadOrderHistory(services, 'o1')).data[0].changes;
  };

  it('shows why work went on without a signed repair order, from the order', async () => {
    await expect(
      changes({
        id: 'o1',
        repair_order_waived_at: at,
        repair_order_waiver_reason: 'Key box',
      }),
    ).resolves.toEqual([
      { field: 'repairOrderWaiver', before: null, after: 'Key box' },
    ]);
  });

  it.each([
    ['the reason was erased', at, null],
    ['a later waiver replaced it', new Date(at.getTime() + 1000), 'Phone'],
  ])(
    'keeps the entry without a reason when %s',
    async (_case, time, reason) => {
      await expect(
        changes({
          id: 'o1',
          repair_order_waived_at: time,
          repair_order_waiver_reason: reason,
        }),
      ).resolves.toEqual([
        { field: 'repairOrderWaiver', before: null, after: null },
      ]);
    },
  );
});

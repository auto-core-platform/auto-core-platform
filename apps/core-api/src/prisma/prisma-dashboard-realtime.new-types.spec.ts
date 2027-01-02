import { describe, expect, it, vi } from 'vitest';
import { BULK_EVENT_CAP } from './prisma-dashboard-realtime.targets.js';
import {
  buildAllModelsHandlers,
  runWithTenant,
  TENANT_ID,
} from './prisma-dashboard-realtime.spec.support.js';

const FORBIDDEN_KEY = /amount|price|cost|value|quantity|name|sku|purpose|iban/i;

function delegateKey(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

type Case = {
  type: string;
  model: string;
  row: Record<string, unknown>;
  siteId?: string;
  entityId: string;
};

/** Every type added by AUT-2508 with a row as the pre-read returns it. Extra columns must never reach the payload. */
const CASES: Case[] = [
  {
    type: 'LOANER_VEHICLE',
    model: 'LoanerVehicle',
    row: { id: 'lv-1', site_id: 'site-a', name: 'Loaner One' },
    siteId: 'site-a',
    entityId: 'lv-1',
  },
  {
    type: 'LOANER_BOOKING',
    model: 'LoanerBooking',
    row: { id: 'lb-1', loaner_vehicle: { site_id: 'site-a' } },
    siteId: 'site-a',
    entityId: 'lb-1',
  },
  {
    type: 'EMPLOYEE',
    model: 'Employee',
    row: { id: 'emp-1', name: 'Some Person' },
    entityId: 'emp-1',
  },
  {
    type: 'BANK_TRANSACTION',
    model: 'BankTransaction',
    row: { id: 'bt-1', amount: '12.00', purpose: 'invoice' },
    entityId: 'bt-1',
  },
  {
    type: 'REVENUE_GROUP',
    model: 'RevenueGroup',
    row: { id: 7, name: 'Parts' },
    entityId: '7',
  },
  {
    type: 'INVENTORY_STOCK',
    model: 'InventoryStock',
    row: {
      id: 'stock-1',
      catalog_item_id: 'part-1',
      site_id: 'site-a',
      quantity_on_hand: '4',
    },
    siteId: 'site-a',
    entityId: 'part-1',
  },
  {
    type: 'STORAGE_LOCATION',
    model: 'StorageLocation',
    row: { id: 'loc-1', site_id: 'site-a', name: 'Shelf A' },
    siteId: 'site-a',
    entityId: 'loc-1',
  },
  {
    type: 'INVENTORY_COUNT',
    model: 'InventoryCount',
    row: { id: 'count-1', site_id: 'site-a' },
    siteId: 'site-a',
    entityId: 'count-1',
  },
  {
    type: 'BAY',
    model: 'Bay',
    row: { id: 'bay-1', site_id: 'site-a', name: 'Bay One', is_active: true },
    siteId: 'site-a',
    entityId: 'bay-1',
  },
  {
    type: 'SITE',
    model: 'Site',
    row: { id: 'site-a', slot_minutes: 15, name: 'Main Site' },
    siteId: 'site-a',
    entityId: 'site-a',
  },
  // The event names the customer (customer_id), never the note text (AUT-2675).
  {
    type: 'CUSTOMER_NOTE',
    model: 'CustomerNote',
    row: { id: 'note-1', customer_id: 'cust-1', body: 'Private remark' },
    entityId: 'cust-1',
  },
  // The event names the request and its site only, never the signee or the signing link (AUT-2735).
  {
    type: 'SIGNATURE_REQUEST',
    model: 'SignatureRequest',
    row: {
      id: 'sig-1',
      site_id: 'site-a',
      status: 'SIGNED',
      signee_name: 'Max Muster',
    },
    siteId: 'site-a',
    entityId: 'sig-1',
  },
];

async function bulkUpdate(model: string, rows: unknown[]) {
  const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
  const findMany = vi.fn().mockResolvedValue(rows);
  await runWithTenant(() =>
    handlers.updateMany.call(
      { [delegateKey(model)]: { findMany } },
      {
        model,
        args: { where: {} },
        query: vi.fn().mockResolvedValue({ count: rows.length }),
      },
    ),
  );
  return emitEntityUpdated;
}

describe('new realtime entity types (AUT-2508)', () => {
  describe.each(CASES)('$type', ({ type, model, row, siteId, entityId }) => {
    it('emits entityId, type, action and siteId only (no amounts, names or quantities)', async () => {
      const emit = await bulkUpdate(model, [row]);

      const [[tenantId, payload]] = emit.mock.calls as [
        [string, Record<string, unknown>],
      ];
      expect(tenantId).toBe(TENANT_ID);
      expect(payload).toEqual({
        type,
        action: 'UPDATED',
        entityId,
        ...(siteId ? { siteId } : {}),
      });
      expect(
        Object.keys(payload).filter((key) => FORBIDDEN_KEY.test(key)),
      ).toEqual([]);
    });

    it('emits a CREATED event for a single create without leaking result columns', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const created = { ...row, tenant_id: 't', status: 'X' };

      await runWithTenant(() =>
        handlers.create.call(
          {
            [delegateKey(model)]: {
              findFirst: vi.fn().mockResolvedValue(row),
            },
          },
          {
            model,
            args: { data: {} },
            query: vi.fn().mockResolvedValue(created),
          },
        ),
      );

      const [[, payload]] = emitEntityUpdated.mock.calls as [
        [string, Record<string, unknown>],
      ];
      expect(payload).toMatchObject({ type, action: 'CREATED', entityId });
      expect(Object.keys(payload).sort()).toEqual(
        ['action', 'entityId', ...(siteId ? ['siteId'] : []), 'type'].sort(),
      );
    });
  });

  describe('row-lock writes on bays and sites (AUT-2605)', () => {
    const lockWrites = [
      [
        'Bay',
        {
          where: { id: 'b1', is_active: true },
          data: { updatedAt: new Date() },
        },
      ],
      [
        'Site',
        { where: { id: 's1', is_active: true }, data: { is_active: true } },
      ],
    ] as const;

    it.each(lockWrites)('%s lock write emits nothing', async (model, args) => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const findMany = vi
        .fn()
        .mockResolvedValue([{ id: 'x', site_id: 's1' }]);
      await runWithTenant(() =>
        handlers.updateMany.call(
          { [delegateKey(model)]: { findMany } },
          { model, args, query: vi.fn().mockResolvedValue({ count: 1 }) },
        ),
      );
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('a real bay change and a real site deactivation still emit', async () => {
      const bay = await bulkUpdate('Bay', [{ id: 'b1', site_id: 's1' }]);
      expect(bay).toHaveBeenCalledTimes(1);
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      await runWithTenant(() =>
        handlers.updateMany.call(
          { site: { findMany: vi.fn().mockResolvedValue([{ id: 's1' }]) } },
          {
            model: 'Site',
            args: { where: { id: 's1' }, data: { is_active: false } },
            query: vi.fn().mockResolvedValue({ count: 1 }),
          },
        ),
      );
      expect(emitEntityUpdated).toHaveBeenCalledTimes(1);
    });
  });

  describe('INVENTORY_STOCK (stock bookings: receive, correct, transfer, storno, inventory count)', () => {
    it('names the part, not the stock row, for stock updates of existing rows', async () => {
      const emit = await bulkUpdate('InventoryStock', [
        { id: 'stock-1', catalog_item_id: 'part-1', site_id: 'site-a' },
        { id: 'stock-2', catalog_item_id: 'part-2', site_id: 'site-b' },
      ]);

      expect(emit.mock.calls.map(([, payload]) => payload)).toEqual([
        {
          type: 'INVENTORY_STOCK',
          action: 'UPDATED',
          entityId: 'part-1',
          siteId: 'site-a',
        },
        {
          type: 'INVENTORY_STOCK',
          action: 'UPDATED',
          entityId: 'part-2',
          siteId: 'site-b',
        },
      ]);
    });

    it('emits once per part and site when a first receipt creates stock rows with createMany', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers.createMany.call(undefined, {
          model: 'InventoryStock',
          args: {
            data: [
              {
                catalog_item_id: 'part-1',
                site_id: 'site-a',
                location_id: 'l1',
              },
              {
                catalog_item_id: 'part-1',
                site_id: 'site-a',
                location_id: 'l2',
              },
              {
                catalog_item_id: 'part-1',
                site_id: 'site-b',
                location_id: 'l3',
              },
            ],
          },
          query: vi.fn().mockResolvedValue({ count: 3 }),
        }),
      );

      expect(
        emitEntityUpdated.mock.calls.map(([, payload]) => payload),
      ).toEqual([
        {
          type: 'INVENTORY_STOCK',
          action: 'CREATED',
          entityId: 'part-1',
          siteId: 'site-a',
        },
        {
          type: 'INVENTORY_STOCK',
          action: 'CREATED',
          entityId: 'part-1',
          siteId: 'site-b',
        },
      ]);
    });

    it('collapses a createMany above the cap into one summary event per site', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const data = Array.from({ length: BULK_EVENT_CAP + 1 }, (_, index) => ({
        catalog_item_id: `part-${index}`,
        site_id: 'site-a',
      }));

      await runWithTenant(() =>
        handlers.createMany.call(undefined, {
          model: 'InventoryStock',
          args: { data },
          query: vi.fn().mockResolvedValue({ count: data.length }),
        }),
      );

      expect(
        emitEntityUpdated.mock.calls.map(([, payload]) => payload),
      ).toEqual([
        {
          type: 'INVENTORY_STOCK',
          action: 'CREATED',
          bulk: true,
          siteId: 'site-a',
        },
      ]);
    });

    it('does not emit for createMany of models that are not stock rows', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers.createMany.call(undefined, {
          model: 'StorageLocation',
          args: { data: [{ site_id: 'site-a' }] },
          query: vi.fn().mockResolvedValue({ count: 1 }),
        }),
      );

      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('bank reversal and allocation carry entityId (R7, R11)', () => {
    it.each([
      ['Invoice', 'INVOICE'],
      ['Payment', 'PAYMENT'],
      ['BankTransaction', 'BANK_TRANSACTION'],
    ])('%s updateMany emits %s with the row id', async (model, type) => {
      const emit = await bulkUpdate(model, [{ id: 'row-1' }]);

      expect(emit).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ type, action: 'UPDATED', entityId: 'row-1' }),
      );
    });
  });

  it('emits exactly one event per row for a deleted employee (one event per mutation)', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

    await runWithTenant(() =>
      handlers.delete.call(
        { employee: {} },
        {
          model: 'Employee',
          args: { where: { id: 'emp-1' } },
          query: vi.fn().mockResolvedValue({ id: 'emp-1', name: 'Gone' }),
        },
      ),
    );

    expect(emitEntityUpdated.mock.calls.map(([, payload]) => payload)).toEqual([
      { type: 'EMPLOYEE', action: 'DELETED', entityId: 'emp-1' },
    ]);
  });

  describe('workshop order write paths carry entityId and siteId (R5)', () => {
    it.each([
      ['reschedule (update of the planned time)', 'update', 'UPDATED'],
      ['cancel (update to CANCELLED)', 'update', 'UPDATED'],
    ] as const)('%s', async (_label, operation, action) => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers[operation].call(
          { workshopOrder: { findFirst: vi.fn() } },
          {
            model: 'WorkshopOrder',
            args: { where: { id: 'wo-1' }, data: {} },
            query: vi
              .fn()
              .mockResolvedValue({ id: 'wo-1', site_id: 'site-a' }),
          },
        ),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_ORDER',
        action,
        entityId: 'wo-1',
        siteId: 'site-a',
      });
    });

    it.each([
      ['board assign (guarded updateMany)', 'wo-2'],
      ['cancel with status guard (updateMany)', 'wo-3'],
    ])('%s', async (_label, orderId) => {
      const emit = await bulkUpdate('WorkshopOrder', [
        {
          id: orderId,
          site_id: 'site-a',
          mechanic: { user: { firebaseUid: 'uid-1' } },
        },
      ]);

      expect(emit).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_ORDER',
        action: 'UPDATED',
        entityId: orderId,
        siteId: 'site-a',
        techRecipients: ['uid-1'],
      });
    });
  });
});

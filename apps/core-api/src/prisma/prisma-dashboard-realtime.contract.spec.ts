import type { DashboardEntityType } from '../dashboard-realtime/dashboard-events.types.js';
import { emitRealtimeForOperation } from './prisma-dashboard-realtime.extension.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';
import {
  buildAllModelsHandlers,
  runWithTenant,
  TENANT_ID,
} from './prisma-dashboard-realtime.spec.support.js';
import {
  BULK_EVENT_CAP,
  REALTIME_SITE_PATHS,
} from './prisma-dashboard-realtime.targets.js';

/**
 * Exhaustive on purpose: a new DashboardEntityType without a model here fails the typecheck (AUT-2508). ESTIMATE is
 * emitted explicitly after commit by EstimateRealtimeService, and
 * WORKSHOP_CAPACITY is a signal derived from several models (prisma-dashboard-realtime.capacity.spec.ts);
 * LEGACY_OPEN_ITEM_SNAPSHOT is emitted once per publish by the import handler (AUT-2985).
 */
const MODEL_BY_TYPE: Record<
  Exclude<
    DashboardEntityType,
    'ESTIMATE' | 'WORKSHOP_CAPACITY' | 'LEGACY_OPEN_ITEM_SNAPSHOT'
  >,
  string
> = {
  PURCHASE_ORDER: 'PurchaseOrder',
  PURCHASE_INVOICE: 'PurchaseInvoice',
  WORKSHOP_ORDER: 'WorkshopOrder',
  WORKSHOP_TASK: 'WorkshopTask',
  WORKSHOP_TASK_LINE_ITEM: 'WorkshopTaskLineItem',
  WORKSHOP_MEDIA: 'WorkshopMedia',
  LABOR_ENTRY: 'LaborEntry',
  SALES_ORDER: 'SalesOrder',
  CATALOG_ITEM: 'CatalogItem',
  CUSTOMER: 'Customer',
  VENDOR: 'Vendor',
  VEHICLE: 'Vehicle',
  VEHICLE_PURCHASE: 'VehiclePurchase',
  VEHICLE_SALE: 'VehicleSale',
  ATTENDANCE_EVENT: 'AttendanceEvent',
  LEAVE_REQUEST: 'LeaveRequest',
  EMPLOYEE_WORK_SCHEDULE: 'EmployeeWorkSchedule',
  PARTS_RESERVATION: 'PartsReservation',
  PARTS_REQUISITION: 'PartsRequisition',
  INVOICE: 'Invoice',
  CREDIT_NOTE: 'CreditNote',
  PAYMENT: 'Payment',
  FISCAL_RECEIPT: 'FiscalReceipt',
  SAVED_VIEW: 'SavedView',
  TYRE_SET: 'TyreSet',
  WORKSHOP_BOOKING_REQUEST: 'WorkshopBookingRequest',
  LOANER_VEHICLE: 'LoanerVehicle',
  LOANER_BOOKING: 'LoanerBooking',
  EMPLOYEE: 'Employee',
  BANK_TRANSACTION: 'BankTransaction',
  REVENUE_GROUP: 'RevenueGroup',
  INVENTORY_STOCK: 'InventoryStock',
  STORAGE_LOCATION: 'StorageLocation',
  INVENTORY_COUNT: 'InventoryCount',
  BAY: 'Bay',
  SITE: 'Site',
  CUSTOMER_NOTE: 'CustomerNote',
  SIGNATURE_REQUEST: 'SignatureRequest',
};

const BULK_OPS = [
  ['updateMany', 'UPDATED'],
  ['deleteMany', 'DELETED'],
] as const;

/** A row carrying its site along the type's site path (workshop rows without a site are dropped, AUT-2705). */
function siteRowOf(type: DashboardEntityType): object {
  const path = REALTIME_SITE_PATHS[type] ?? [];
  return path.reduceRight<unknown>(
    (inner, key) => ({ [key]: inner }),
    'site-a',
  ) as object;
}

function delegateWith(rows: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const findFirst = jest.fn().mockResolvedValue(null);
  return { findMany, findFirst };
}

describe('entity_updated contract (AUT-2508)', () => {
  describe.each(
    Object.entries(MODEL_BY_TYPE).filter(
      ([type]) =>
        type !== 'SAVED_VIEW' && type !== 'TYRE_SET' && type !== 'SITE',
    ),
  )('%s', (type, model) => {
    it.each(BULK_OPS)(
      '%s emits one event per matched row with entityId',
      async (operation, action) => {
        const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
        const siteRow = siteRowOf(type as DashboardEntityType);
        const delegate = delegateWith([
          {
            id: 'row-1',
            catalog_item_id: 'row-1',
            customer_id: 'row-1',
            ...siteRow,
          },
          {
            id: 'row-2',
            catalog_item_id: 'row-2',
            customer_id: 'row-2',
            ...siteRow,
          },
        ]);
        const key = model.charAt(0).toLowerCase() + model.slice(1);
        const query = jest.fn().mockResolvedValue({ count: 2 });

        await runWithTenant(() =>
          handlers[operation].call(
            { [key]: delegate },
            { model, args: { where: {} }, query },
          ),
        );

        const calls = emitEntityUpdated.mock.calls as [
          string,
          { entityId?: string; type: string; action: string },
        ][];
        expect(calls.map(([, payload]) => payload.entityId)).toEqual([
          'row-1',
          'row-2',
        ]);
        for (const [tenantId, payload] of calls) {
          expect(tenantId).toBe(TENANT_ID);
          expect(payload).toMatchObject({ type, action });
        }
      },
    );
  });

  describe.each(
    Object.entries(MODEL_BY_TYPE).filter(
      ([type]) =>
        REALTIME_SITE_PATHS[type as DashboardEntityType] &&
        type !== 'TYRE_SET' &&
        type !== 'SITE',
    ),
  )('%s site routing', (type, model) => {
    it('emits siteId on bulk events', async () => {
      const path = REALTIME_SITE_PATHS[type as DashboardEntityType] ?? [];
      const row = path.reduceRight<unknown>(
        (inner, key) => ({ [key]: inner }),
        'site-a',
      );
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const key = model.charAt(0).toLowerCase() + model.slice(1);
      const delegate = delegateWith([
        { id: 'row-1', catalog_item_id: 'row-1', ...(row as object) },
      ]);

      await runWithTenant(() =>
        handlers.deleteMany.call(
          { [key]: delegate },
          {
            model,
            args: { where: {} },
            query: jest.fn().mockResolvedValue({ count: 1 }),
          },
        ),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ entityId: 'row-1', siteId: 'site-a' }),
      );
    });
  });

  it('reads ids before the write, so deleteMany still names the deleted rows', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const order: string[] = [];
    const findMany = jest.fn().mockImplementation(() => {
      order.push('read');
      return Promise.resolve([{ id: 'pay-1', site_id: 'site-a' }]);
    });
    const query = jest.fn().mockImplementation(() => {
      order.push('write');
      return Promise.resolve({ count: 1 });
    });

    await runWithTenant(() =>
      handlers.deleteMany.call(
        { payment: { findMany } },
        { model: 'Payment', args: { where: { id: 'pay-1' } }, query },
      ),
    );

    expect(order).toEqual(['read', 'write']);
    expect(findMany).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      select: { id: true, site_id: true },
      take: BULK_EVENT_CAP + 1,
    });
    expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
      type: 'PAYMENT',
      action: 'DELETED',
      entityId: 'pay-1',
      siteId: 'site-a',
    });
  });

  it('reads through the transaction client when the write runs in a transaction', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const outsideFindMany = jest.fn().mockResolvedValue([]);
    const txFindMany = jest.fn().mockResolvedValue([{ id: 'wo-1' }]);

    await runWithTenant(() =>
      PrismaTransactionContext.run(
        { workshopOrder: { findMany: txFindMany } } as never,
        () =>
          handlers.updateMany.call(
            { workshopOrder: { findMany: outsideFindMany } },
            {
              model: 'WorkshopOrder',
              args: { where: { status: 'OPEN' } },
              query: jest.fn().mockResolvedValue({ count: 1 }),
            },
          ),
      ),
    );

    expect(outsideFindMany).not.toHaveBeenCalled();
    expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
      type: 'WORKSHOP_ORDER',
      action: 'UPDATED',
      entityId: 'wo-1',
    });
  });

  it('emits nothing when the bulk write matches no row', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

    await runWithTenant(() =>
      handlers.updateMany.call(
        { workshopOrder: delegateWith([]) },
        {
          model: 'WorkshopOrder',
          args: { where: {} },
          query: jest.fn().mockResolvedValue({ count: 0 }),
        },
      ),
    );

    expect(emitEntityUpdated).not.toHaveBeenCalled();
  });

  it('bounds the read and collapses a bulk write above the cap into one summary event per site', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const rows = Array.from({ length: BULK_EVENT_CAP + 1 }, (_, index) => ({
      id: `pay-${index}`,
      site_id: 'site-a',
    }));
    const delegate = {
      ...delegateWith(rows),
      groupBy: jest
        .fn()
        .mockResolvedValue([{ site_id: 'site-a' }, { site_id: 'site-b' }]),
    };

    await runWithTenant(() =>
      handlers.updateMany.call(
        { payment: delegate },
        {
          model: 'Payment',
          args: { where: {} },
          query: jest.fn().mockResolvedValue({ count: 500 }),
        },
      ),
    );

    expect(delegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: BULK_EVENT_CAP + 1 }),
    );
    expect(emitEntityUpdated.mock.calls).toEqual([
      [
        TENANT_ID,
        { type: 'PAYMENT', action: 'UPDATED', bulk: true, siteId: 'site-a' },
      ],
      [
        TENANT_ID,
        { type: 'PAYMENT', action: 'UPDATED', bulk: true, siteId: 'site-b' },
      ],
    ]);
  });

  it('reports the status read after the write on bulk PAYMENT events (payment reversal)', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'pay-1', site_id: 'site-a' }])
      .mockResolvedValueOnce([{ id: 'pay-1', status: 'REVERSED' }]);

    await runWithTenant(() =>
      handlers.updateMany.call(
        { payment: { findMany } },
        {
          model: 'Payment',
          args: { where: { id: 'pay-1' }, data: { status: 'REVERSED' } },
          query: jest.fn().mockResolvedValue({ count: 1 }),
        },
      ),
    );

    expect(findMany).toHaveBeenLastCalledWith({
      where: { id: { in: ['pay-1'] } },
      select: { id: true, status: true },
    });
    expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
      type: 'PAYMENT',
      action: 'UPDATED',
      entityId: 'pay-1',
      siteId: 'site-a',
      status: 'REVERSED',
    });
  });

  it('looks up the site of a created fiscal receipt through its payment', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const findFirst = jest
      .fn()
      .mockResolvedValue({ id: 'fr-1', payment: { site_id: 'site-a' } });

    await runWithTenant(() =>
      handlers.update.call(
        { fiscalReceipt: { findFirst } },
        {
          model: 'FiscalReceipt',
          args: { where: { id: 'fr-1' }, data: {} },
          query: jest.fn().mockResolvedValue({ id: 'fr-1' }),
        },
      ),
    );

    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'fr-1' },
      select: { id: true, payment: { select: { site_id: true } } },
    });
    expect(emitEntityUpdated).toHaveBeenCalledWith(
      TENANT_ID,
      expect.objectContaining({ entityId: 'fr-1', siteId: 'site-a' }),
    );
  });

  it('does not read before a delete or after a create of a type with a direct or no site column', async () => {
    const { handlers } = buildAllModelsHandlers();
    const customer = delegateWith([]);

    await runWithTenant(() =>
      handlers.delete.call(
        { customer },
        {
          model: 'Customer',
          args: { where: { id: 'c-1' } },
          query: jest.fn().mockResolvedValue({ id: 'c-1' }),
        },
      ),
    );

    expect(customer.findMany).not.toHaveBeenCalled();
    expect(customer.findFirst).not.toHaveBeenCalled();
  });

  it.each(['SavedView', 'TyreSet'])(
    '%s bulk writes emit nothing and read nothing: the service emits the single slim event (no duplicate)',
    async (model) => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const delegate = delegateWith([{ id: 'row-1' }]);
      const key = model.charAt(0).toLowerCase() + model.slice(1);

      await runWithTenant(() =>
        handlers.updateMany.call(
          { [key]: delegate },
          {
            model,
            args: { where: {} },
            query: jest.fn().mockResolvedValue({ count: 1 }),
          },
        ),
      );

      expect(delegate.findMany).not.toHaveBeenCalled();
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    },
  );

  describe('TECH recipients and sites of workshop and HR events', () => {
    const uid = (firebaseUid: string) => ({ user: { firebaseUid } });

    it('reads site and recipient with the ids in one bounded select', async () => {
      const { handlers } = buildAllModelsHandlers();
      const findMany = jest.fn().mockResolvedValue([]);

      await runWithTenant(() =>
        handlers.updateMany.call(
          { workshopTask: { findMany } },
          {
            model: 'WorkshopTask',
            args: { where: {} },
            query: jest.fn().mockResolvedValue({ count: 0 }),
          },
        ),
      );

      expect(findMany).toHaveBeenCalledWith({
        where: {},
        select: {
          id: true,
          workshop_order: {
            select: {
              site_id: true,
              mechanic: { select: { user: { select: { firebaseUid: true } } } },
            },
          },
          mechanic: { select: { user: { select: { firebaseUid: true } } } },
        },
        take: BULK_EVENT_CAP + 1,
      });
    });

    it.each([
      [
        'WorkshopTask',
        'WORKSHOP_TASK',
        {
          mechanic: uid('task-mech'),
          workshop_order: { site_id: 'site-a', mechanic: uid('order-mech') },
        },
        'task-mech',
      ],
      [
        'WorkshopTask',
        'WORKSHOP_TASK',
        {
          mechanic: null,
          workshop_order: { site_id: 'site-a', mechanic: uid('order-mech') },
        },
        'order-mech',
      ],
      [
        'WorkshopOrder',
        'WORKSHOP_ORDER',
        { site_id: 'site-a', mechanic: uid('order-mech') },
        'order-mech',
      ],
      [
        'WorkshopTaskLineItem',
        'WORKSHOP_TASK_LINE_ITEM',
        {
          workshop_task: {
            mechanic: uid('task-mech'),
            workshop_order: { site_id: 'site-a', mechanic: null },
          },
        },
        'task-mech',
      ],
      [
        'LaborEntry',
        'LABOR_ENTRY',
        {
          employee: uid('emp-1'),
          workshop_task: { workshop_order: { site_id: 'site-a' } },
        },
        'emp-1',
      ],
    ])(
      '%s bulk event carries the assigned mechanic (%#)',
      async (model, type, row, recipient) => {
        const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
        const key = model.charAt(0).toLowerCase() + model.slice(1);

        await runWithTenant(() =>
          handlers.updateMany.call(
            { [key]: delegateWith([{ id: 'row-1', ...row }]) },
            {
              model,
              args: { where: {} },
              query: jest.fn().mockResolvedValue({ count: 1 }),
            },
          ),
        );

        expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
          type,
          action: 'UPDATED',
          entityId: 'row-1',
          siteId: 'site-a',
          techRecipients: [recipient],
        });
      },
    );

    it.each([
      ['AttendanceEvent', 'ATTENDANCE_EVENT'],
      ['LeaveRequest', 'LEAVE_REQUEST'],
    ])(
      '%s event names the employee concerned and no reason',
      async (model, type) => {
        const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
        const key = model.charAt(0).toLowerCase() + model.slice(1);

        await runWithTenant(() =>
          handlers.updateMany.call(
            {
              [key]: delegateWith([{ id: 'row-1', employee: uid('emp-1') }]),
            },
            {
              model,
              args: { where: {} },
              query: jest.fn().mockResolvedValue({ count: 1 }),
            },
          ),
        );

        expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
          type,
          action: 'UPDATED',
          entityId: 'row-1',
          techRecipients: ['emp-1'],
        });
      },
    );

    it('looks up site and recipient of a created task in one query', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const findFirst = jest.fn().mockResolvedValue({
        id: 'task-1',
        mechanic: uid('task-mech'),
        workshop_order: { site_id: 'site-a' },
      });

      await runWithTenant(() =>
        handlers.create.call(
          { workshopTask: { findFirst } },
          {
            model: 'WorkshopTask',
            args: { data: {} },
            query: jest.fn().mockResolvedValue({ id: 'task-1' }),
          },
        ),
      );

      expect(findFirst).toHaveBeenCalledTimes(1);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'CREATED',
        entityId: 'task-1',
        siteId: 'site-a',
        techRecipients: ['task-mech'],
      });
    });

    it('reads site and recipient of a labor entry before it is deleted', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const findMany = jest.fn().mockResolvedValue([
        {
          id: 'le-1',
          employee: uid('emp-1'),
          workshop_task: { workshop_order: { site_id: 'site-a' } },
        },
      ]);

      await runWithTenant(() =>
        handlers.delete.call(
          { laborEntry: { findMany } },
          {
            model: 'LaborEntry',
            args: { where: { id: 'le-1' } },
            query: jest.fn().mockResolvedValue({ id: 'le-1' }),
          },
        ),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'LABOR_ENTRY',
        action: 'DELETED',
        entityId: 'le-1',
        siteId: 'site-a',
        techRecipients: ['emp-1'],
      });
    });

    it('never adds a recipient to types TECH may not see', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers.updateMany.call(
          {
            vehicleSale: delegateWith([
              { id: 'vs-1', site_id: 'site-a', employee: uid('emp-1') },
            ]),
          },
          {
            model: 'VehicleSale',
            args: { where: {} },
            query: jest.fn().mockResolvedValue({ count: 1 }),
          },
        ),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'VEHICLE_SALE',
        action: 'UPDATED',
        entityId: 'vs-1',
        siteId: 'site-a',
      });
    });
  });

  it('never emits an id-less event for a single write result', () => {
    const emitEntityUpdated = jest.fn();

    runWithTenant(() =>
      emitRealtimeForOperation(
        { emitEntityUpdated },
        'WorkshopOrder',
        'updateMany',
        { count: 4 },
      ),
    );

    expect(emitEntityUpdated).not.toHaveBeenCalled();
  });
});

import type { DashboardEntityType } from '../dashboard-realtime/dashboard-events.types.js';
import {
  BULK_EVENT_CAP,
  emitRealtimeForOperation,
} from './prisma-dashboard-realtime.extension.js';
import {
  buildAllModelsHandlers,
  runWithTenant,
  TENANT_ID,
} from './prisma-dashboard-realtime.spec.support.js';
import { REALTIME_SITE_PATHS } from './prisma-dashboard-realtime.targets.js';

/** Exhaustive on purpose: a new DashboardEntityType without a model here fails the typecheck (AUT-2508). */
const MODEL_BY_TYPE: Record<DashboardEntityType, string> = {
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
};

const BULK_OPS = [
  ['updateMany', 'UPDATED'],
  ['deleteMany', 'DELETED'],
] as const;

function delegateWith(rows: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const findFirst = jest.fn().mockResolvedValue(null);
  return { findMany, findFirst };
}

describe('entity_updated contract (AUT-2508)', () => {
  describe.each(Object.entries(MODEL_BY_TYPE))('%s', (type, model) => {
    it.each(BULK_OPS)(
      '%s emits one event per matched row with entityId',
      async (operation, action) => {
        const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
        const delegate = delegateWith([{ id: 'row-1' }, { id: 'row-2' }]);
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

    it('emits siteId whenever the type has a site path', async () => {
      const path = REALTIME_SITE_PATHS[type as DashboardEntityType];
      if (!path) {
        return;
      }
      const row = path.reduceRight<unknown>(
        (inner, key) => ({ [key]: inner }),
        'site-a',
      );
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const key = model.charAt(0).toLowerCase() + model.slice(1);
      const delegate = delegateWith([{ id: 'row-1', ...(row as object) }]);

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
      return Promise.resolve([{ id: 'wo-1', site_id: 'site-a' }]);
    });
    const query = jest.fn().mockImplementation(() => {
      order.push('write');
      return Promise.resolve({ count: 1 });
    });

    await runWithTenant(() =>
      handlers.deleteMany.call(
        { workshopOrder: { findMany } },
        { model: 'WorkshopOrder', args: { where: { id: 'wo-1' } }, query },
      ),
    );

    expect(order).toEqual(['read', 'write']);
    expect(findMany).toHaveBeenCalledWith({
      where: { id: 'wo-1' },
      select: { id: true, site_id: true },
    });
    expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
      type: 'WORKSHOP_ORDER',
      action: 'DELETED',
      entityId: 'wo-1',
      siteId: 'site-a',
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

  it('collapses a bulk write above the cap into one summary event per site', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const rows = Array.from({ length: BULK_EVENT_CAP + 1 }, (_, index) => ({
      id: `wo-${index}`,
      site_id: index % 2 === 0 ? 'site-a' : 'site-b',
    }));

    await runWithTenant(() =>
      handlers.updateMany.call(
        { workshopOrder: delegateWith(rows) },
        {
          model: 'WorkshopOrder',
          args: { where: {} },
          query: jest.fn().mockResolvedValue({ count: rows.length }),
        },
      ),
    );

    expect(emitEntityUpdated.mock.calls).toEqual([
      [
        TENANT_ID,
        {
          type: 'WORKSHOP_ORDER',
          action: 'UPDATED',
          bulk: true,
          siteId: 'site-a',
        },
      ],
      [
        TENANT_ID,
        {
          type: 'WORKSHOP_ORDER',
          action: 'UPDATED',
          bulk: true,
          siteId: 'site-b',
        },
      ],
    ]);
  });

  it('looks up the site of a created task through its order', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const findFirst = jest
      .fn()
      .mockResolvedValue({
        id: 'task-1',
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

    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      select: { id: true, workshop_order: { select: { site_id: true } } },
    });
    expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
      type: 'WORKSHOP_TASK',
      action: 'CREATED',
      entityId: 'task-1',
      siteId: 'site-a',
    });
  });

  it('reads the site of a task before deleting it', async () => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
    const findMany = jest
      .fn()
      .mockResolvedValue([
        { id: 'task-1', workshop_order: { site_id: 'site-a' } },
      ]);

    await runWithTenant(() =>
      handlers.delete.call(
        { workshopTask: { findMany } },
        {
          model: 'WorkshopTask',
          args: { where: { id: 'task-1' } },
          query: jest.fn().mockResolvedValue({ id: 'task-1' }),
        },
      ),
    );

    expect(emitEntityUpdated).toHaveBeenCalledWith(
      TENANT_ID,
      expect.objectContaining({ entityId: 'task-1', siteId: 'site-a' }),
    );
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

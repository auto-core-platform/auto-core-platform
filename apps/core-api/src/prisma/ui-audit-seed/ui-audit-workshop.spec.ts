import { describe, expect, it, vi, type Mock } from 'vitest';
import { WorkshopTaskStatus } from '@prisma/client';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import type {
  UiAuditMasterData,
  UiAuditVehicleKey,
} from './ui-audit-master-data.js';
import { seedUiAuditWorkshop } from './ui-audit-workshop.js';

const VEHICLE_KEYS: UiAuditVehicleKey[] = [
  'transporter',
  'passat',
  'yaris',
  'golf',
  'octavia',
];

function buildMaster(): UiAuditMasterData {
  const vehicles = Object.fromEntries(
    VEHICLE_KEYS.map((key) => [
      key,
      { id: `vehicle-${key}`, customerId: `customer-${key}` },
    ]),
  ) as UiAuditMasterData['vehicles'];
  return {
    customers: {} as UiAuditMasterData['customers'],
    vehicles,
    bays: { main: ['bay-1', 'bay-2', 'bay-3'], graz: ['bay-g1'] },
    mechanicEmployeeId: 'employee-mechanic',
    advisorEmployeeId: 'employee-advisor',
    seedEmployeeIds: ['employee-mechanic', 'employee-advisor'],
  };
}

function buildContext() {
  let taskCounter = 0;
  const intake = {
    create: vi.fn().mockResolvedValue({ id: 'order-1' }),
  };
  const tasks = {
    createTask: vi.fn(() =>
      Promise.resolve({ id: `task-${(taskCounter += 1)}` }),
    ),
    replaceTaskLineItems: vi.fn().mockResolvedValue({}),
    updateTask: vi.fn().mockResolvedValue({}),
  };
  const estimates = {
    createForOrder: vi
      .fn()
      .mockResolvedValue({ versions: [{ id: 'version-1', version: 1 }] }),
    sendVersion: vi.fn().mockResolvedValue({ total_gross: '120.00' }),
  };
  const approval = {
    recordAdvisorDecision: vi.fn().mockResolvedValue({}),
  };
  const workshopInvoice = {
    createInvoiceFromOrder: vi.fn().mockResolvedValue({ id: 'invoice-1' }),
  };
  const invoices = { issueInvoice: vi.fn().mockResolvedValue({}) };
  const byName: Record<string, unknown> = {
    WorkshopIntakeService: intake,
    WorkshopTaskService: tasks,
    WorkshopEstimateService: estimates,
    WorkshopEstimateApprovalService: approval,
    WorkshopInvoiceService: workshopInvoice,
    InvoicesService: invoices,
  };
  const app = {
    get: vi.fn((token: { name: string }) => {
      const found = byName[token.name];
      if (!found) throw new Error(`No mock for ${token.name}`);
      return found;
    }),
  };
  const ctx = {
    app,
    prisma: {
      workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
      invoice: { findFirst: vi.fn().mockResolvedValue(null) },
      // No catalog article: the pickable part line is skipped.
      catalogItem: { findFirst: vi.fn().mockResolvedValue(null) },
      // The requested part line of UIA-WO-11.
      $transaction: vi.fn().mockResolvedValue([]),
      workshopTaskLineItem: { create: vi.fn() },
      workshopTask: { updateMany: vi.fn() },
    },
    tenantId: 'tenant-1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log: vi.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, intake, tasks, approval, workshopInvoice, invoices };
}

describe('seedUiAuditWorkshop: finishing tasks (AUT-2273)', () => {
  it.each([
    {
      key: 'UIA-WO-05',
      statuses: [WorkshopTaskStatus.DONE, WorkshopTaskStatus.DONE],
      reason: expect.stringContaining('KVA abgelehnt'),
    },
    {
      key: 'UIA-WO-06',
      statuses: [WorkshopTaskStatus.DONE],
      reason: undefined,
    },
    {
      key: 'UIA-WO-08',
      statuses: [WorkshopTaskStatus.IN_PROGRESS],
      reason: undefined,
    },
  ])(
    '$key sends estimateOverrideReason only when the spec has one',
    async ({ key, statuses, reason }) => {
      const { ctx, tasks } = buildContext();

      await seedUiAuditWorkshop(ctx, buildMaster(), [key]);

      expect(tasks.updateTask.mock.calls).toEqual(
        statuses.map((status, index) => [
          'order-1',
          `task-${index + 1}`,
          { status, estimateOverrideReason: reason },
        ]),
      );
    },
  );

  it('keeps UIA-WO-05 as "KVA abgelehnt, Arbeit erledigt": declines the estimate before finishing the tasks', async () => {
    const { ctx, tasks, approval } = buildContext();

    await seedUiAuditWorkshop(ctx, buildMaster(), ['UIA-WO-05']);

    expect(approval.recordAdvisorDecision).toHaveBeenCalledWith(
      'version-1',
      expect.objectContaining({ decision: 'DECLINED' }),
    );
    const declinedAt =
      approval.recordAdvisorDecision.mock.invocationCallOrder[0];
    expect(
      tasks.updateTask.mock.invocationCallOrder.every(
        (order) => order > declinedAt,
      ),
    ).toBe(true);
  });
});

describe('seedUiAuditWorkshop: intake next to a scheduled order (AUT-1955)', () => {
  it('creates UIA-WO-10 and UIA-WO-11 as separate orders, so the appointments stay scheduled', async () => {
    const { ctx, intake } = buildContext();

    await seedUiAuditWorkshop(ctx, buildMaster(), ['UIA-WO-10', 'UIA-WO-11']);

    expect(intake.create.mock.calls.map(([dto]) => dto)).toEqual([
      expect.objectContaining({
        vehicleId: 'vehicle-golf',
        createSeparate: true,
      }),
      expect.objectContaining({
        vehicleId: 'vehicle-octavia',
        createSeparate: true,
      }),
    ]);
  });

  it('leaves the decision open for orders without a scheduled sibling', async () => {
    const { ctx, intake } = buildContext();

    await seedUiAuditWorkshop(ctx, buildMaster(), ['UIA-WO-05']);

    expect(intake.create).toHaveBeenCalledTimes(1);
    expect(intake.create.mock.calls[0][0].createSeparate).toBeUndefined();
  });
});

describe('seedUiAuditWorkshop: continue a stopped run (AUT-1277)', () => {
  function withExistingOrder(
    harness: ReturnType<typeof buildContext>,
    invoice: { id: string; status: string } | null,
  ) {
    const prisma = harness.ctx.prisma as unknown as {
      workshopOrder: { findFirst: Mock };
      invoice: { findFirst: Mock };
    };
    prisma.workshopOrder.findFirst.mockResolvedValue({ id: 'order-existing' });
    prisma.invoice.findFirst.mockResolvedValue(invoice);
  }

  it('creates and issues the missing invoice of an order that already exists', async () => {
    const harness = buildContext();
    withExistingOrder(harness, null);

    await seedUiAuditWorkshop(harness.ctx, buildMaster(), ['UIA-WO-06']);

    expect(harness.intake.create).not.toHaveBeenCalled();
    expect(harness.workshopInvoice.createInvoiceFromOrder).toHaveBeenCalledWith(
      'order-existing',
    );
    expect(harness.invoices.issueInvoice).toHaveBeenCalledWith('invoice-1');
  });

  it('issues an invoice that was left in DRAFT without creating a second one', async () => {
    const harness = buildContext();
    withExistingOrder(harness, { id: 'invoice-draft', status: 'DRAFT' });

    await seedUiAuditWorkshop(harness.ctx, buildMaster(), ['UIA-WO-06']);

    expect(
      harness.workshopInvoice.createInvoiceFromOrder,
    ).not.toHaveBeenCalled();
    expect(harness.invoices.issueInvoice).toHaveBeenCalledWith('invoice-draft');
  });

  it('changes nothing on a second run when the invoice is already issued', async () => {
    const harness = buildContext();
    withExistingOrder(harness, { id: 'invoice-1', status: 'ISSUED' });

    await seedUiAuditWorkshop(harness.ctx, buildMaster(), ['UIA-WO-06']);

    expect(harness.intake.create).not.toHaveBeenCalled();
    expect(
      harness.workshopInvoice.createInvoiceFromOrder,
    ).not.toHaveBeenCalled();
    expect(harness.invoices.issueInvoice).not.toHaveBeenCalled();
  });
});

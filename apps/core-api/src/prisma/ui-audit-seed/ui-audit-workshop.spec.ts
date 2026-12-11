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
  };
}

function buildContext() {
  let taskCounter = 0;
  const intake = {
    create: jest.fn().mockResolvedValue({ id: 'order-1' }),
  };
  const tasks = {
    createTask: jest.fn(() =>
      Promise.resolve({ id: `task-${(taskCounter += 1)}` }),
    ),
    replaceTaskLineItems: jest.fn().mockResolvedValue({}),
    updateTask: jest.fn().mockResolvedValue({}),
  };
  const estimates = {
    createForOrder: jest
      .fn()
      .mockResolvedValue({ versions: [{ id: 'version-1', version: 1 }] }),
    sendVersion: jest.fn().mockResolvedValue({ total_gross: '120.00' }),
  };
  const approval = {
    recordAdvisorDecision: jest.fn().mockResolvedValue({}),
  };
  const workshopInvoice = {
    createInvoiceFromOrder: jest.fn().mockResolvedValue({ id: 'invoice-1' }),
  };
  const invoices = { issueInvoice: jest.fn().mockResolvedValue({}) };
  const byName: Record<string, unknown> = {
    WorkshopIntakeService: intake,
    WorkshopTaskService: tasks,
    WorkshopEstimateService: estimates,
    WorkshopEstimateApprovalService: approval,
    WorkshopInvoiceService: workshopInvoice,
    InvoicesService: invoices,
  };
  const app = {
    get: jest.fn((token: { name: string }) => {
      const found = byName[token.name];
      if (!found) throw new Error(`No mock for ${token.name}`);
      return found;
    }),
  };
  const ctx = {
    app,
    prisma: {
      workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      // No catalog article: the pickable part line is skipped.
      catalogItem: { findFirst: jest.fn().mockResolvedValue(null) },
      // The requested part line of UIA-WO-11.
      $transaction: jest.fn().mockResolvedValue([]),
      workshopTaskLineItem: { create: jest.fn() },
      workshopTask: { updateMany: jest.fn() },
    },
    tenantId: 'tenant-1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log: jest.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, intake, tasks, approval };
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

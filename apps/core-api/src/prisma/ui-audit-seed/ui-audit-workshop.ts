import {
  InvoiceStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { InvoicesService } from '../../invoices/invoices.service.js';
import { WorkshopEstimateApprovalService } from '../../workshop/workshop-estimate-approval.service.js';
import { WorkshopEstimateService } from '../../workshop/workshop-estimate.service.js';
import { WorkshopIntakeService } from '../../workshop/workshop-intake.service.js';
import { WorkshopInvoiceService } from '../../workshop/workshop-invoice.service.js';
import { WorkshopTaskService } from '../../workshop/workshop-task.service.js';
import {
  retryExpiredTransaction as retry,
  runAs,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { upcomingSlotDay, viennaDateTime } from './ui-audit-dates.js';
import type {
  UiAuditMasterData,
  UiAuditVehicleKey,
} from './ui-audit-master-data.js';

type Line = {
  type: WorkshopLineItemType;
  itemNo: string;
  description: string;
  qty: number;
  unitPrice: number;
};

type TaskSpec = {
  title: string;
  lines: Line[];
  /** SKU of a stocked catalog item; adds a pickable PART line (pick list demand). */
  pickPartSku?: string;
  /** Quantity of the pickable PART line; defaults to 2. */
  pickQuantity?: number;
  /** AUT-1483 part request without catalog article (execution status REQUESTED). */
  requestedPart?: { itemNo: string; description: string };
  status?: WorkshopTaskStatus;
};

type EstimateOutcome = 'DRAFT' | 'SENT' | 'APPROVED' | 'DECLINED';

type OrderSpec = {
  key: string;
  site: 'main' | 'graz';
  vehicle: UiAuditVehicleKey;
  status: 'SCHEDULED' | 'INTAKE';
  /**
   * Day offset from today and start hour (Vienna time); the order is planned for 2 hours.
   * `'upcoming'`: today at `hour` while that is still ahead, else the next weekday (AUT-2274).
   */
  slot: { day: number | 'upcoming'; hour: number };
  /** Exact planned window; overrides `slot`. */
  scheduledAt?: { start: Date; end: Date };
  bay?: number;
  assignMechanic?: boolean;
  /** Assigns this mechanic instead of the tablet mechanic (`assignMechanic`). */
  mechanicId?: string;
  odometer: number;
  reportedIssue: string;
  tasks: TaskSpec[];
  estimate?: EstimateOutcome;
  /** Advisor reason to finish the work without an approved estimate (AUT-2023 gate, AUT-2273). */
  estimateOverrideReason?: string;
  /**
   * Intake for a vehicle that also has a scheduled seed order: create a separate order and leave the
   * appointment untouched. Without it the intake takes the appointment over, or answers 409
   * SCHEDULED_ORDER_DECISION_REQUIRED when it is on another day (AUT-1955).
   */
  createSeparate?: true;
  /** Issue the workshop invoice; `PAID` orders are paid by the bank statement step. */
  invoice?: 'ISSUED' | 'PAID';
};

export const labor = (
  description: string,
  hours: number,
  rate = 128,
): Line => ({
  type: WorkshopLineItemType.LABOR,
  itemNo: 'AW',
  description,
  qty: hours,
  unitPrice: rate,
});
const fee = (description: string, amount: number): Line => ({
  type: WorkshopLineItemType.FEE,
  itemNo: 'GEB',
  description,
  qty: 1,
  unitPrice: amount,
});
const part = (
  itemNo: string,
  description: string,
  qty: number,
  unitPrice: number,
): Line => ({
  type: WorkshopLineItemType.PART,
  itemNo,
  description,
  qty,
  unitPrice,
});

const ORDERS: OrderSpec[] = [
  {
    key: 'UIA-WO-01',
    site: 'main',
    vehicle: 'golf',
    status: 'SCHEDULED',
    slot: { day: 1, hour: 8 },
    bay: 0,
    assignMechanic: true,
    odometer: 48210,
    reportedIssue:
      '§57a-Begutachtung fällig, Kunde bringt das Fahrzeug morgen früh.',
    tasks: [],
  },
  {
    key: 'UIA-WO-02',
    site: 'main',
    vehicle: 'octavia',
    status: 'SCHEDULED',
    slot: { day: 'upcoming', hour: 14 },
    bay: 1,
    odometer: 112400,
    reportedIssue: 'Klappern an der Vorderachse beim Überfahren von Kanten.',
    tasks: [],
  },
  {
    key: 'UIA-WO-03',
    site: 'main',
    vehicle: 'a4',
    status: 'INTAKE',
    slot: { day: 0, hour: 8 },
    bay: 0,
    assignMechanic: true,
    odometer: 98760,
    reportedIssue: 'Bremsen quietschen, Verschleißanzeige leuchtet.',
    tasks: [
      {
        title: 'Bremsbeläge vorne erneuern',
        lines: [
          labor('Bremsbeläge vorne aus- und einbauen', 1.2),
          fee('Entsorgung Altteile', 9.9),
        ],
        pickPartSku: 'BP-1014-ZF',
      },
      {
        title: '§57a-Begutachtung',
        lines: [
          labor('Wiederkehrende Begutachtung nach §57a KFG', 0.8),
          fee('Prüfplakette', 4.5),
        ],
      },
    ],
    estimate: 'SENT',
  },
  {
    key: 'UIA-WO-04',
    site: 'main',
    vehicle: 'clio',
    status: 'INTAKE',
    slot: { day: 0, hour: 10 },
    bay: 2,
    assignMechanic: true,
    odometer: 35120,
    reportedIssue: 'Jahresservice laut Serviceheft, Klimaanlage kühlt schwach.',
    tasks: [
      {
        title: 'Ölservice nach Herstellervorgabe',
        lines: [
          labor('Motoröl und Ölfilter wechseln', 0.6),
          part('OEL-5W30', 'Motoröl 5W-30, 4,5 l', 4.5, 14.9),
        ],
        pickPartSku: 'OF-1013-CON',
        status: WorkshopTaskStatus.IN_PROGRESS,
      },
      {
        title: 'Klimaanlage prüfen und befüllen',
        lines: [
          labor('Klimaservice mit Dichtheitsprüfung', 0.9),
          fee('Kältemittel R1234yf', 59),
        ],
      },
    ],
    estimate: 'APPROVED',
  },
  {
    key: 'UIA-WO-05',
    site: 'main',
    vehicle: 'transporter',
    status: 'INTAKE',
    slot: { day: -1, hour: 9 },
    bay: 1,
    odometer: 154300,
    reportedIssue:
      'Reifenwechsel auf Winterreifen und Scheibenwischer erneuern.',
    tasks: [
      {
        title: 'Räderwechsel Sommer auf Winter',
        lines: [
          labor('Kompletträder umstecken und auswuchten', 0.7),
          fee('Ventile erneuern', 12),
        ],
        status: WorkshopTaskStatus.DONE,
      },
      {
        title: 'Scheibenwischer vorne erneuern',
        lines: [
          labor('Wischerblätter tauschen', 0.2),
          part('WB-SET', 'Wischerblatt-Satz vorne', 1, 39.9),
        ],
        status: WorkshopTaskStatus.DONE,
      },
    ],
    estimate: 'DECLINED',
    estimateOverrideReason:
      'KVA abgelehnt; Räderwechsel und Wischer hat der Kunde bei der Abholung mündlich beauftragt.',
  },
  {
    key: 'UIA-WO-06',
    site: 'main',
    vehicle: 'passat',
    status: 'INTAKE',
    slot: { day: -3, hour: 8 },
    bay: 0,
    odometer: 187650,
    reportedIssue: 'Zahnriemenwechsel laut Intervall.',
    tasks: [
      {
        title: 'Zahnriemen mit Wasserpumpe erneuern',
        lines: [
          labor('Zahnriemen und Wasserpumpe tauschen', 3.5),
          part('ZR-KIT', 'Zahnriemensatz mit Wasserpumpe', 1, 289),
          fee('Kühlmittel G13', 24.5),
        ],
        status: WorkshopTaskStatus.DONE,
      },
    ],
    invoice: 'ISSUED',
  },
  {
    key: 'UIA-WO-07',
    site: 'main',
    vehicle: 'sprinter',
    status: 'INTAKE',
    slot: { day: -6, hour: 8 },
    bay: 2,
    odometer: 203400,
    reportedIssue: 'Fahrzeug zieht nach rechts, Achsvermessung gewünscht.',
    tasks: [
      {
        title: 'Achsvermessung und Spur einstellen',
        lines: [
          labor('Achsvermessung mit Protokoll', 1.0),
          fee('Kleinmaterial', 6.5),
        ],
        status: WorkshopTaskStatus.DONE,
      },
    ],
    invoice: 'PAID',
  },
  {
    key: 'UIA-WO-08',
    site: 'graz',
    vehicle: 'yaris',
    status: 'INTAKE',
    slot: { day: 0, hour: 9 },
    bay: 0,
    odometer: 22340,
    reportedIssue: 'Erstes Service, Bremsflüssigkeit prüfen.',
    tasks: [
      {
        title: 'Inspektion mit Bremsflüssigkeitstest',
        lines: [
          labor('Inspektion nach Herstellervorgabe', 1.5),
          fee('Altölentsorgung', 7.5),
        ],
        status: WorkshopTaskStatus.IN_PROGRESS,
      },
    ],
  },
  {
    key: 'UIA-WO-09',
    site: 'main',
    vehicle: 'fabia',
    status: 'INTAKE',
    slot: { day: 0, hour: 12 },
    assignMechanic: true,
    odometer: 141900,
    reportedIssue: 'Batterie schwach, Fahrzeug springt morgens schlecht an.',
    tasks: [
      {
        title: 'Batterie testen und erneuern',
        lines: [
          labor('Batterietest und Tausch', 0.4),
          part('BAT-70', 'Starterbatterie 12 V 70 Ah', 1, 149),
        ],
      },
    ],
    estimate: 'DRAFT',
  },
  {
    key: 'UIA-WO-10',
    site: 'main',
    vehicle: 'golf',
    status: 'INTAKE',
    createSeparate: true,
    slot: { day: 0, hour: 15 },
    bay: 1,
    odometer: 48300,
    reportedIssue: 'Ölwechsel, Teile bereits bereitgelegt.',
    tasks: [
      {
        title: 'Ölfilter wechseln',
        lines: [labor('Ölfilter tauschen', 0.3)],
        pickPartSku: 'OF-1007-MAH',
      },
    ],
  },
  {
    key: 'UIA-WO-11',
    site: 'main',
    vehicle: 'octavia',
    status: 'INTAKE',
    createSeparate: true,
    slot: { day: 0, hour: 16 },
    bay: 2,
    odometer: 112500,
    reportedIssue: 'Bremsen und Luftfilter, Teile teilweise bereitgelegt.',
    tasks: [
      {
        title: 'Bremsbeläge hinten erneuern',
        lines: [labor('Bremsbeläge hinten tauschen', 1.0)],
        pickPartSku: 'BP-1026-HEL',
        requestedPart: {
          itemNo: 'ANF-001',
          description: 'Verschleißwarnkontakt (Anforderung)',
        },
      },
      {
        title: 'Wischergummi erneuern',
        lines: [labor('Wischergummi tauschen', 0.2)],
        pickPartSku: 'WB-1034-BOS',
        pickQuantity: 5,
      },
    ],
  },
];

export type UiAuditWorkshopResult = { orderIds: Record<string, string> };

export async function seedUiAuditWorkshop(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  /** Limits the step to these order keys (e2e suites that need only some orders). */
  only?: readonly string[],
): Promise<UiAuditWorkshopResult> {
  const orderIds: Record<string, string> = {};
  let created = 0;
  let completed = 0;
  const specs = only
    ? ORDERS.filter((spec) => only.includes(spec.key))
    : ORDERS;
  for (const spec of specs) {
    const existing = await ctx.prisma.workshopOrder.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites[spec.site],
        notes: { startsWith: spec.key },
      },
      select: { id: true },
    });
    if (existing) {
      orderIds[spec.key] = existing.id;
      // Idempotent per record: an order whose run stopped before the invoice is finished now.
      if (
        spec.invoice &&
        (await runAs(ctx, ctx.sites[spec.site], () =>
          finishInvoice(ctx, existing.id),
        ))
      ) {
        completed += 1;
      }
      continue;
    }
    const siteId = ctx.sites[spec.site];
    const order = await runAs(ctx, siteId, () =>
      createOrder(ctx, master, spec),
    );
    orderIds[spec.key] = order.orderId;
    created += 1;
  }
  ctx.log(
    `workshop: ${created} orders created, ${completed} completed, ${specs.length - created - completed} already present`,
  );
  return { orderIds };
}

/** Creates the order through the services; call it inside `runAs` for the order's site. */
export async function createOrder(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  spec: OrderSpec,
): Promise<{ orderId: string; taskIds: string[]; invoiceId?: string }> {
  const vehicle = master.vehicles[spec.vehicle];
  const bays = master.bays[spec.site];
  const day =
    spec.slot.day === 'upcoming'
      ? upcomingSlotDay(spec.slot.hour)
      : spec.slot.day;
  const order = await retry(() =>
    service(ctx, WorkshopIntakeService).create({
      vehicleId: vehicle.id,
      customerId: vehicle.customerId,
      status: WorkshopOrderStatus[spec.status],
      createSeparate: spec.createSeparate,
      bayId: spec.bay === undefined ? undefined : bays[spec.bay],
      mechanicId:
        spec.mechanicId ??
        (spec.assignMechanic ? master.mechanicEmployeeId : undefined),
      scheduledStartAt: (
        spec.scheduledAt?.start ?? viennaDateTime(day, spec.slot.hour)
      ).toISOString(),
      scheduledEndAt: (
        spec.scheduledAt?.end ?? viennaDateTime(day, spec.slot.hour + 2)
      ).toISOString(),
      odometer: spec.odometer,
      fuelLevel: 50,
      reportedIssue: spec.reportedIssue,
      notes: `${spec.key} · UI-Audit-Demo`,
    }),
  );

  const tasks = service(ctx, WorkshopTaskService);
  const taskIds: string[] = [];
  for (const taskSpec of spec.tasks) {
    const task = await retry(() =>
      tasks.createTask(order.id, { title: taskSpec.title }),
    );
    taskIds.push(task.id);
    await retry(() =>
      tasks.replaceTaskLineItems(order.id, task.id, {
        expectedLineItemsVersion: 0,
        items: taskSpec.lines.map((line) => ({ ...line })),
      }),
    );
    await addPartDemandLines(ctx, task.id, taskSpec);
  }

  if (spec.estimate) {
    await seedEstimate(ctx, order.id, spec.estimate);
  }

  for (const [index, taskSpec] of spec.tasks.entries()) {
    if (taskSpec.status) {
      await retry(() =>
        tasks.updateTask(order.id, taskIds[index], {
          status: taskSpec.status,
          estimateOverrideReason: spec.estimateOverrideReason,
        }),
      );
    }
  }

  if (spec.invoice) {
    const invoiceId = await finishInvoice(ctx, order.id);
    return { orderId: order.id, taskIds, invoiceId: invoiceId ?? undefined };
  }
  return { orderId: order.id, taskIds };
}

/**
 * Creates the invoice of `orderId` and issues it, continuing from whatever a stopped run left:
 * no invoice yet, or one still in DRAFT. Returns the invoice id, or null when it was already issued.
 */
async function finishInvoice(
  ctx: UiAuditSeedContext,
  orderId: string,
): Promise<string | null> {
  const existing = await ctx.prisma.invoice.findFirst({
    where: { tenant_id: ctx.tenantId, workshop_order_id: orderId },
    select: { id: true, status: true },
  });
  if (existing && existing.status !== InvoiceStatus.DRAFT) return null;
  const invoiceId =
    existing?.id ??
    (await service(ctx, WorkshopInvoiceService).createInvoiceFromOrder(orderId))
      .id;
  await service(ctx, InvoicesService).issueInvoice(invoiceId);
  return invoiceId;
}

/**
 * Adds a PART line bound to a stocked catalog item, the same row the catalog hit route
 * (`lines/from-catalog`) writes. That route needs a signed hit from an external catalog
 * provider, which a local seed does not have, so the row is written here directly.
 */
async function addPickablePartLine(
  ctx: UiAuditSeedContext,
  taskId: string,
  sku: string,
  quantity: number,
) {
  const item = await ctx.prisma.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, sku },
    select: { id: true, sku: true, name: true, retail_price: true },
  });
  if (!item) {
    ctx.log(
      `workshop: catalog item ${sku} missing, pickable part line skipped`,
    );
    return;
  }
  await ctx.prisma.$transaction([
    ctx.prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: ctx.tenantId,
        workshop_task_id: taskId,
        type: WorkshopLineItemType.PART,
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        item_no: item.sku,
        description: item.name,
        quantity: new Prisma.Decimal(quantity),
        unit_price: item.retail_price,
        catalog_item_id: item.id,
      },
    }),
    ctx.prisma.workshopTask.updateMany({
      where: { id: taskId, tenant_id: ctx.tenantId },
      data: { line_items_version: { increment: 1 } },
    }),
  ]);
}

/** Adds the pickable and the requested PART line a task spec asks for. */
async function addPartDemandLines(
  ctx: UiAuditSeedContext,
  taskId: string,
  spec: TaskSpec,
) {
  if (spec.pickPartSku) {
    await addPickablePartLine(
      ctx,
      taskId,
      spec.pickPartSku,
      spec.pickQuantity ?? 2,
    );
  }
  if (spec.requestedPart) {
    await addRequestedPartLine(ctx, taskId, spec.requestedPart);
  }
}

/** A mechanic's part request without catalog article: the row `REQUESTED` that parts staff resolve (AUT-1483). */
async function addRequestedPartLine(
  ctx: UiAuditSeedContext,
  taskId: string,
  requested: { itemNo: string; description: string },
) {
  await ctx.prisma.$transaction([
    ctx.prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: ctx.tenantId,
        workshop_task_id: taskId,
        type: WorkshopLineItemType.PART,
        part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
        item_no: requested.itemNo,
        description: requested.description,
        quantity: new Prisma.Decimal(1),
        unit_price: new Prisma.Decimal(0),
      },
    }),
    ctx.prisma.workshopTask.updateMany({
      where: { id: taskId, tenant_id: ctx.tenantId },
      data: { line_items_version: { increment: 1 } },
    }),
  ]);
}

async function seedEstimate(
  ctx: UiAuditSeedContext,
  orderId: string,
  outcome: EstimateOutcome,
) {
  const estimates = service(ctx, WorkshopEstimateService);
  const estimate = await estimates.createForOrder(orderId);
  const versionId = latestVersionId(estimate);
  if (outcome === 'DRAFT') return;
  const sent = await estimates.sendVersion(versionId);
  if (outcome === 'SENT') return;
  await service(ctx, WorkshopEstimateApprovalService).recordAdvisorDecision(
    versionId,
    {
      decision: outcome,
      channel: 'PHONE',
      amount_quoted_gross: sent.total_gross ?? '0.00',
      note:
        outcome === 'APPROVED'
          ? 'Kunde hat telefonisch freigegeben.'
          : 'Kunde lässt die Arbeiten in einer anderen Werkstatt machen.',
    },
  );
}

function latestVersionId(estimate: {
  versions: { id: string; version: number }[];
}): string {
  const id = [...estimate.versions].sort((a, b) => b.version - a.version)[0]
    ?.id;
  if (!id) throw new Error('Estimate has no version');
  return id;
}

import { EmployeeRole, Prisma, WorkshopTaskStatus } from '@prisma/client';
import { LIVE_ORDER_STATUSES } from '../../workshop/workshop-intake-query.helpers.js';
import { runAs, type UiAuditSeedContext } from './ui-audit-context.js';
import { viennaDate } from './ui-audit-dates.js';
import { ensureWorkSchedules } from './ui-audit-hr.js';
import {
  planUiAuditLaborJobs,
  type LaborPlanMechanic,
  type PlannedLaborJob,
} from './ui-audit-labor-plan.js';
import {
  ensureEmployee,
  type UiAuditMasterData,
  type UiAuditVehicleKey,
} from './ui-audit-master-data.js';
import { createOrder, labor } from './ui-audit-workshop.js';

const KPI_MARKER = 'UIA-KPI-';
const GRAZ_MECHANIC = 'Stefan Wallner';
const DAY_MS = 86_400_000;

/**
 * AUT-2087: recorded labor time for `/workshop/reports/kpis` and the dashboard KPI card. Every
 * active mechanic (Vienna, and Stefan Wallner in Graz) gets invoiced jobs from the first day of
 * the previous month up to today: labor entries (clocked hours), the mechanic on the order and an
 * issued invoice per job (sold hours). Runs once: when `UIA-KPI-` orders exist it adds nothing.
 */
export async function seedUiAuditLabor(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  now = new Date(),
): Promise<void> {
  const mechanics = await ensureMechanicSchedules(ctx, now);
  const marked = await ctx.prisma.workshopOrder.count({
    where: {
      tenant_id: ctx.tenantId,
      site_id: { in: [ctx.sites.main, ctx.sites.graz] },
      notes: { startsWith: KPI_MARKER },
    },
  });
  if (marked > 0) {
    ctx.log(
      `labor: ${marked} KPI orders already present, nothing added (after an aborted run the KPI data may be partial: use --reset)`,
    );
    return;
  }
  const jobs = planUiAuditLaborJobs(mechanics, now);
  const vehicles = {
    main: await vehiclesWithoutLiveOrder(ctx, master, ctx.sites.main),
    graz: await vehiclesWithoutLiveOrder(ctx, master, ctx.sites.graz),
  };
  let entries = 0;
  for (const [index, job] of jobs.entries()) {
    const siteVehicles = vehicles[job.site];
    const vehicle = siteVehicles[index % siteVehicles.length];
    entries += await createJob(ctx, master, job, vehicle, index, now);
  }
  ctx.log(
    `labor: ${jobs.length} invoiced orders with ${entries} labor entries for ${mechanics.length} mechanics`,
  );
}

/** Adds the Graz mechanic, gives every active mechanic a schedule and returns them with their site. */
async function ensureMechanicSchedules(
  ctx: UiAuditSeedContext,
  now: Date,
): Promise<LaborPlanMechanic[]> {
  const grazMechanicId = await ensureEmployee(ctx, {
    name: GRAZ_MECHANIC,
    role: EmployeeRole.MECHANIC,
  });
  // A schedule can only be written for the active site.
  await runAs(ctx, ctx.sites.graz, () =>
    ensureWorkSchedules(ctx, [{ id: grazMechanicId }], ctx.sites.graz, now),
  );
  const mechanics = await ctx.prisma.employee.findMany({
    where: {
      tenant_id: ctx.tenantId,
      role: EmployeeRole.MECHANIC,
      is_active: true,
    },
    select: { id: true },
    orderBy: { name: 'asc' },
  });
  await ensureWorkSchedules(ctx, mechanics, ctx.sites.main, now);
  const schedules = await ctx.prisma.employeeWorkSchedule.findMany({
    where: {
      tenant_id: ctx.tenantId,
      employee_id: { in: mechanics.map((mechanic) => mechanic.id) },
    },
    select: { employee_id: true, site_id: true },
    orderBy: { effective_from: 'asc' },
  });
  // The latest schedule decides the site.
  const siteByEmployee = new Map(
    schedules.map((schedule) => [schedule.employee_id, schedule.site_id]),
  );
  return mechanics.flatMap((mechanic): LaborPlanMechanic[] => {
    const siteId = siteByEmployee.get(mechanic.id);
    if (siteId === ctx.sites.main) return [{ id: mechanic.id, site: 'main' }];
    if (siteId === ctx.sites.graz) return [{ id: mechanic.id, site: 'graz' }];
    return [];
  });
}

/** A vehicle can have one live order per site; older databases may already hold some. */
async function vehiclesWithoutLiveOrder(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  siteId: string,
): Promise<UiAuditVehicleKey[]> {
  const live = await ctx.prisma.workshopOrder.findMany({
    where: {
      tenant_id: ctx.tenantId,
      site_id: siteId,
      status: { in: LIVE_ORDER_STATUSES },
    },
    select: { vehicle_id: true },
  });
  const busy = new Set(live.map((order) => order.vehicle_id));
  const free = (Object.keys(master.vehicles) as UiAuditVehicleKey[]).filter(
    (key) => !busy.has(master.vehicles[key].id),
  );
  if (free.length === 0)
    throw new Error('labor: no vehicle without a live order');
  return free;
}

async function createJob(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  job: PlannedLaborJob,
  vehicle: UiAuditVehicleKey,
  index: number,
  now: Date,
): Promise<number> {
  const created = await runAs(ctx, ctx.sites[job.site], () =>
    createOrder(ctx, master, {
      key: job.key,
      site: job.site,
      vehicle,
      status: 'INTAKE',
      slot: { day: job.firstDay, hour: 8 },
      // The planned window is the recorded work, so it never ends after now.
      scheduledAt: {
        start: job.tasks[0].entries[0].startedAt,
        end: job.invoiceDate,
      },
      mechanicId: job.mechanicId,
      odometer: 40_000 + index * 1_375,
      reportedIssue: 'Wartung und Reparatur laut Auftrag.',
      tasks: job.tasks.map((task) => ({
        title: task.title,
        lines: [labor(task.labor, task.standardHours)],
        status: WorkshopTaskStatus.DONE,
      })),
      invoice: 'ISSUED',
    }),
  );
  const data = job.tasks.flatMap((task, taskIndex) =>
    task.entries.map((entry) => ({
      tenant_id: ctx.tenantId,
      workshop_task_id: created.taskIds[taskIndex],
      employee_id: job.mechanicId,
      started_at: entry.startedAt,
      ended_at: entry.endedAt,
    })),
  );
  await ctx.prisma.laborEntry.createMany({ data });
  await ctx.prisma.workshopOrder.updateMany({
    where: { id: created.orderId, tenant_id: ctx.tenantId },
    data: {
      createdAt: new Date(data[0].started_at.getTime() - 15 * 60_000),
    },
  });
  if (created.invoiceId) {
    await backdateInvoice(ctx, created.invoiceId, job, now);
  }
  return data.length;
}

/**
 * The invoice service always issues with today's date. The KPI report needs invoices in the
 * previous month, so the seed moves the issued invoice to the last worked day of its job.
 * shortcut: the archived PDF keeps today's date; only rows and snapshot move. Fine for a demo seed.
 */
async function backdateInvoice(
  ctx: UiAuditSeedContext,
  invoiceId: string,
  job: PlannedLaborJob,
  now: Date,
): Promise<void> {
  const firstDate = viennaDate(job.firstDay, now);
  const lastDate = viennaDate(job.lastDay, now);
  const invoice = await ctx.prisma.invoice.findFirst({
    where: { id: invoiceId, tenant_id: ctx.tenantId },
    select: { date_day: true, due_date: true, snapshot: true },
  });
  if (!invoice) throw new Error(`labor: invoice ${invoiceId} not found`);
  // date_day is the Vienna day the service issued on; the due date keeps its distance to it.
  const shiftDays = Math.round(
    (Date.parse(`${lastDate}T00:00:00.000Z`) - invoice.date_day.getTime()) /
      DAY_MS,
  );
  const snapshot = invoice.snapshot as Prisma.JsonObject | null;
  await ctx.prisma.invoice.updateMany({
    where: { id: invoiceId, tenant_id: ctx.tenantId },
    data: {
      date: job.invoiceDate,
      due_date: new Date(invoice.due_date.getTime() + shiftDays * DAY_MS),
      supply_date_from: new Date(`${firstDate}T00:00:00.000Z`),
      supply_date_to: new Date(`${lastDate}T00:00:00.000Z`),
      ...(snapshot && {
        snapshot: {
          ...snapshot,
          date: lastDate,
          due_date: shiftIsoDate(snapshot.due_date, shiftDays),
          supply_date_from: firstDate,
          supply_date_to: lastDate,
        },
      }),
    },
  });
}

function shiftIsoDate(value: Prisma.JsonValue | undefined, days: number) {
  if (typeof value !== 'string') return value ?? null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

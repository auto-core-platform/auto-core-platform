import { WorkshopLineItemType } from '@prisma/client';
import { clockedMs } from './clocked-duration.js';

/**
 * Labor margin and efficiency for one workshop order (AUT-40).
 *
 * Mirrors `calculateTaskRawTotals` and the order-level labor analytics in
 * `apps/core-web/src/pages/workshop/hooks/useWorkshopCalculations.ts`, so the
 * backend and the checkout view agree on the same line items.
 *
 * Only the workshop order detail (REST) and the MCP `get_workshop_order` read
 * use this helper. Both compute the full summary; for callers without
 * `vehicle_stock.cost.read` the shared response redaction
 * (`VehicleCostVisibility.redact`) removes the line rates and nulls cost and
 * margin (AUT-4413). The mechanic surfaces deliberately hide pricing.
 */

export type WorkshopLaborLineInput = {
  id: string;
  type: WorkshopLineItemType;
  qty: number;
  unitPrice: number;
  standardAw: number | null;
  actualHours: number | null;
  internalCostRate: number | null;
  /** AUT-4352: qty counts units; standardAw holds the hours of one unit. */
  isFixedPrice?: boolean;
};

/** Planned hours of a line: a fixed price keeps them per unit (AUT-4352). */
function plannedHours(line: WorkshopLaborLineInput): number | null {
  if (!line.isFixedPrice || line.standardAw === null) return line.standardAw;
  return line.standardAw * line.qty;
}

export type WorkshopLaborTaskInput = {
  id: string;
  /** Closed clocked time of the task in hours (AUT-2468); read-only, never billed. */
  trackedHours?: number | null;
  lineItems?: WorkshopLaborLineInput[] | null;
};

export type WorkshopLaborSummaryLine = {
  id: string;
  task_id: string;
  revenue: number;
  cost: number | null;
  margin: number | null;
  efficiency: number | null;
};

export type WorkshopLaborSummaryTotals = {
  revenue: number;
  cost: number | null;
  margin: number | null;
  margin_percent: number | null;
  standard_hours: number;
  actual_hours: number;
  efficiency: number | null;
};

export type WorkshopLaborSummary = {
  line_items: WorkshopLaborSummaryLine[];
  totals: WorkshopLaborSummaryTotals;
  has_cost_data: boolean;
};

/** Revenue, internal cost, margin, and efficiency of one labor line. */
export function summarizeWorkshopLaborLine(
  taskId: string,
  line: WorkshopLaborLineInput,
): WorkshopLaborSummaryLine {
  const revenue = line.qty * line.unitPrice;
  const hours = line.isFixedPrice ? (plannedHours(line) ?? 0) : line.qty;
  const cost =
    line.internalCostRate === null
      ? null
      : (line.actualHours ?? hours) * line.internalCostRate;
  const standardHours = plannedHours(line);
  const efficiency =
    standardHours === null ||
    line.actualHours === null ||
    line.actualHours === 0
      ? null
      : standardHours / line.actualHours;

  return {
    id: line.id,
    task_id: taskId,
    revenue,
    cost,
    margin: cost === null ? null : revenue - cost,
    efficiency,
  };
}

/** Closed clocked time per task in hours, rounded to 2 decimals (AUT-2468). Running entries are not counted. */
export function sumTrackedHoursByTask(
  entries: readonly {
    workshop_task_id: string;
    started_at: Date;
    ended_at: Date | null;
  }[],
): Map<string, number> {
  const msByTask = new Map<string, number>();
  for (const entry of entries) {
    if (entry.ended_at === null) continue;
    const ms = clockedMs(entry.started_at, entry.ended_at);
    msByTask.set(
      entry.workshop_task_id,
      (msByTask.get(entry.workshop_task_id) ?? 0) + ms,
    );
  }
  return new Map(
    [...msByTask].map(([taskId, ms]) => [
      taskId,
      Math.round((ms / 3_600_000) * 100) / 100,
    ]),
  );
}

/** Start of every running (not yet ended) clocked entry per task, so the client can count it up to now (AUT-4060). */
export function runningStartsByTask(
  entries: readonly {
    workshop_task_id: string;
    started_at: Date;
    ended_at: Date | null;
  }[],
): Map<string, string[]> {
  const startsByTask = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.ended_at !== null) continue;
    startsByTask.set(entry.workshop_task_id, [
      ...(startsByTask.get(entry.workshop_task_id) ?? []),
      entry.started_at.toISOString(),
    ]);
  }
  return startsByTask;
}

/**
 * "Ist" of one task (AUT-2468): manually entered actual hours of its LABOR lines win;
 * without any manual value the clocked time is shown. Display only, never used for pricing.
 */
export function resolveTaskActualHours(task: WorkshopLaborTaskInput): number {
  const laborLines = (task.lineItems ?? []).filter(
    (line) => line.type === WorkshopLineItemType.LABOR,
  );
  if (laborLines.some((line) => line.actualHours !== null)) {
    return laborLines.reduce((sum, line) => sum + (line.actualHours ?? 0), 0);
  }
  return task.trackedHours ?? 0;
}

function sumLaborHours(
  tasks: readonly WorkshopLaborTaskInput[],
  pick: (line: WorkshopLaborLineInput) => number | null,
): number {
  return tasks.reduce(
    (sum, task) =>
      sum +
      (task.lineItems ?? [])
        .filter((line) => line.type === WorkshopLineItemType.LABOR)
        .reduce((hours, line) => hours + (pick(line) ?? 0), 0),
    0,
  );
}

/** Order-level labor summary across every task and its LABOR lines. */
export function computeWorkshopLaborSummary(
  tasks: readonly WorkshopLaborTaskInput[],
): WorkshopLaborSummary {
  const laborLines = tasks.flatMap((task) =>
    (task.lineItems ?? [])
      .filter((line) => line.type === WorkshopLineItemType.LABOR)
      .map((line) => summarizeWorkshopLaborLine(task.id, line)),
  );
  const costLines = laborLines.filter(
    (line): line is WorkshopLaborSummaryLine & { cost: number } =>
      line.cost !== null,
  );
  const efficiencies = laborLines
    .map((line) => line.efficiency)
    .filter((efficiency): efficiency is number => efficiency !== null);

  const revenue = laborLines.reduce((sum, line) => sum + line.revenue, 0);
  // Unknown per-line costs must not be silently treated as zero cost:
  // the order totals are only present when every labor line has a rate.
  const cost =
    laborLines.length > 0 && costLines.length === laborLines.length
      ? costLines.reduce((sum, line) => sum + line.cost, 0)
      : null;
  const margin = cost === null ? null : revenue - cost;

  return {
    line_items: laborLines,
    totals: {
      revenue,
      cost,
      margin,
      margin_percent:
        margin === null || revenue <= 0 ? null : (margin / revenue) * 100,
      standard_hours: sumLaborHours(tasks, plannedHours),
      actual_hours: tasks.reduce(
        (sum, task) => sum + resolveTaskActualHours(task),
        0,
      ),
      efficiency:
        efficiencies.length === 0
          ? null
          : efficiencies.reduce((sum, value) => sum + value, 0) /
            efficiencies.length,
    },
    has_cost_data: costLines.length > 0,
  };
}

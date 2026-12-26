import { Prisma } from '@prisma/client';
import { laborLineHours } from '../common/labor/labor-line-hours.js';

/** A task with its LABOR positions only; its own mechanic overrides the order's (ADR-0014 §2.2). */
export type MechanicTask = {
  mechanic_id?: string | null;
  mechanic?: { name: string } | null;
  line_items: Parameters<typeof laborLineHours>[0][];
};

export type MechanicHours = {
  /** Null: the task has no mechanic of its own, or nobody is assigned at all. */
  mechanicId: string | null;
  mechanicName: string | null;
  hours: Prisma.Decimal;
};

const NONE = new Prisma.Decimal(0);

export function laborHoursOf(tasks: MechanicTask[]): Prisma.Decimal {
  return tasks.reduce(
    (total, task) =>
      task.line_items.reduce(
        (sum, item) => sum.plus(laborLineHours(item)),
        total,
      ),
    NONE,
  );
}

/**
 * LABOR hours per mechanic: the task's own one, else `fallback` (the order's).
 * Mechanics without hours are left out.
 */
export function laborByMechanic(
  tasks: MechanicTask[],
  fallback: { mechanicId: string | null; mechanicName: string | null },
): MechanicHours[] {
  const byMechanic = new Map<string | null, MechanicHours>();
  for (const task of tasks) {
    const own = task.mechanic_id
      ? {
          mechanicId: task.mechanic_id,
          mechanicName: task.mechanic?.name ?? null,
        }
      : fallback;
    const known = byMechanic.get(own.mechanicId);
    byMechanic.set(own.mechanicId, {
      mechanicId: own.mechanicId,
      mechanicName: known?.mechanicName ?? own.mechanicName,
      hours: laborHoursOf([task]).plus(known?.hours ?? NONE),
    });
  }
  return [...byMechanic.values()].filter((entry) => entry.hours.greaterThan(0));
}

import { BayKind } from '@prisma/client';
import type { APPOINTMENT_TYPE_SEEDS } from '../online-booking/online-booking.constants.js';

const INSPECTION_57A_KEY =
  'inspection_57a' satisfies (typeof APPOINTMENT_TYPE_SEEDS)[number]['key'];

/** Most special kind first: a §57a lift task must not hide the alignment stand of the same order. */
const KIND_PRIORITY: BayKind[] = [
  BayKind.ALIGNMENT,
  BayKind.WASH,
  BayKind.LIFT,
  BayKind.OTHER,
];

/** An appointment type that names the bay kind it needs. */
export type BayBoundType = {
  name: string;
  seed_key: string | null;
  required_bay_kind: BayKind | null;
};

export type RequirementTask = {
  title?: string;
  is_pickerl?: boolean;
  customer_declined_at?: Date | null;
};

export type BayRequirement = { kind: BayKind; typeName: string };

function taskMatchesType(task: RequirementTask, type: BayBoundType): boolean {
  if (task.is_pickerl && type.seed_key === INSPECTION_57A_KEY) return true;
  return task.title?.trim().toLowerCase() === type.name.trim().toLowerCase();
}

/**
 * AUT-4141: the bay kind an order needs. An order keeps its appointment type only as the task it created
 * (named after the type, or the §57a task), so the tasks are matched against the types with a required kind.
 */
export function bayRequirementOf(
  tasks: RequirementTask[],
  types: BayBoundType[],
): BayRequirement | undefined {
  const open = tasks.filter((task) => !task.customer_declined_at);
  const matching = types.filter((type) =>
    open.some((task) => taskMatchesType(task, type)),
  );
  for (const kind of KIND_PRIORITY) {
    const type = matching.find((row) => row.required_bay_kind === kind);
    if (type) return { kind, typeName: type.name };
  }
  return undefined;
}

/** Adds `bayRequirement` to planner rows whose order needs a bay kind; all others stay as they are. */
export function withBayRequirements<T extends { orderId: string }>(
  rows: T[],
  orders: Array<{ id: string; tasks?: RequirementTask[] }>,
  types: BayBoundType[] = [],
): Array<T & { bayRequirement?: BayRequirement }> {
  if (types.length === 0) return rows;
  const tasksByOrder = new Map(
    orders.map((order) => [order.id, order.tasks ?? []]),
  );
  return rows.map((row) => {
    const bayRequirement = bayRequirementOf(
      tasksByOrder.get(row.orderId) ?? [],
      types,
    );
    return bayRequirement ? { ...row, bayRequirement } : row;
  });
}

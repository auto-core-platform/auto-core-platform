import { EmployeeRole, Prisma } from '@prisma/client';

/** First-ever record of an employee: it covers all days before the first real change. */
export const PRODUCTIVITY_BASELINE_DATE = new Date('1970-01-01T00:00:00.000Z');

export type ProductivityState = {
  role: EmployeeRole;
  productive_percent: number;
};

export type ProductivityRecord = ProductivityState & {
  employee_id: string;
  effective_from: Date;
};

export function defaultProductivePercent(role: EmployeeRole): number {
  if (role === EmployeeRole.MECHANIC) return 100;
  if (role === EmployeeRole.APPRENTICE) return 50;
  return 0;
}

/** Records per employee, keeping the given (ascending by date) order. */
export function indexProductivity(
  records: ProductivityRecord[],
): Map<string, ProductivityRecord[]> {
  const index = new Map<string, ProductivityRecord[]>();
  for (const record of records) {
    const known = index.get(record.employee_id);
    if (known) known.push(record);
    else index.set(record.employee_id, [record]);
  }
  return index;
}

/** State in effect on an ISO date; without a record the current role's default applies. */
export function productivityOn(
  records: ProductivityRecord[] | undefined,
  currentRole: EmployeeRole,
  isoDate: string,
): ProductivityState {
  const day = Date.parse(isoDate);
  const match = records?.findLast(
    (record) => record.effective_from.getTime() <= day,
  );
  return (
    match ?? {
      role: currentRole,
      productive_percent: defaultProductivePercent(currentRole),
    }
  );
}

type EmployeeRef = { tenantId: string; employeeId: string };

export function findProductivityRecords(
  db: Pick<Prisma.TransactionClient, 'employeeProductivity'>,
  tenantId: string,
  employeeId?: string,
): Promise<ProductivityRecord[]> {
  return db.employeeProductivity.findMany({
    where: {
      tenant_id: tenantId,
      ...(employeeId && { employee_id: employeeId }),
    },
    select: {
      employee_id: true,
      effective_from: true,
      role: true,
      productive_percent: true,
    },
    orderBy: [{ employee_id: 'asc' }, { effective_from: 'asc' }],
  });
}

/** Freezes the past before the first change: without this, earlier days would follow the new role. */
async function ensureBaseline(
  tx: Prisma.TransactionClient,
  ref: EmployeeRef,
  role: EmployeeRole,
): Promise<ProductivityRecord[]> {
  const records = await findProductivityRecords(
    tx,
    ref.tenantId,
    ref.employeeId,
  );
  if (records.length > 0) return records;
  const baseline = {
    employee_id: ref.employeeId,
    effective_from: PRODUCTIVITY_BASELINE_DATE,
    role,
    productive_percent: defaultProductivePercent(role),
  };
  await tx.employeeProductivity.create({
    data: { tenant_id: ref.tenantId, ...baseline },
  });
  return [baseline];
}

async function saveRecord(
  tx: Prisma.TransactionClient,
  ref: EmployeeRef,
  effectiveFrom: Date,
  state: ProductivityState,
): Promise<void> {
  const updated = await tx.employeeProductivity.updateMany({
    where: {
      tenant_id: ref.tenantId,
      employee_id: ref.employeeId,
      effective_from: effectiveFrom,
    },
    data: state,
  });
  if (updated.count > 0) return;
  await tx.employeeProductivity.create({
    data: {
      tenant_id: ref.tenantId,
      employee_id: ref.employeeId,
      effective_from: effectiveFrom,
      ...state,
    },
  });
}

/** Explicit setting "productive with x % from date"; the role stays the one in effect on that date. */
export async function setProductivity(
  tx: Prisma.TransactionClient,
  ref: EmployeeRef,
  currentRole: EmployeeRole,
  effectiveFrom: Date,
  productivePercent: number,
): Promise<void> {
  const records = await ensureBaseline(tx, ref, currentRole);
  const { role } = productivityOn(
    records,
    currentRole,
    effectiveFrom.toISOString().slice(0, 10),
  );
  await saveRecord(tx, ref, effectiveFrom, {
    role,
    productive_percent: productivePercent,
  });
}

/**
 * A role change applies from `today`. The share is preset anew only when the two roles have
 * different defaults, so a manual share survives e.g. Meister to Sonstige.
 */
export async function recordRoleChange(
  tx: Prisma.TransactionClient,
  ref: EmployeeRef,
  change: { from: EmployeeRole; to: EmployeeRole; today: Date },
): Promise<void> {
  const records = await ensureBaseline(tx, ref, change.from);
  const current = productivityOn(
    records,
    change.from,
    change.today.toISOString().slice(0, 10),
  );
  const nextDefault = defaultProductivePercent(change.to);
  await saveRecord(tx, ref, change.today, {
    role: change.to,
    productive_percent:
      defaultProductivePercent(change.from) === nextDefault
        ? current.productive_percent
        : nextDefault,
  });
  // Later, already planned shares keep their value but belong to the new role.
  await tx.employeeProductivity.updateMany({
    where: {
      tenant_id: ref.tenantId,
      employee_id: ref.employeeId,
      effective_from: { gt: change.today },
    },
    data: { role: change.to },
  });
}

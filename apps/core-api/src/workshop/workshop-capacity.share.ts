import type { EmployeeRole, Prisma } from '@prisma/client';
import {
  findProductivityRecords,
  indexProductivity,
  productivityOn,
} from '../employee/employee-productivity.js';

/** AUT-3066: the productive share (AUT-3943) of an employee on an ISO date, in percent. */
export async function loadProductiveShares(
  db: Pick<Prisma.TransactionClient, 'employeeProductivity'>,
  tenantId: string,
): Promise<
  (employee: { id: string; role: EmployeeRole }, isoDate: string) => number
> {
  const records = indexProductivity(
    await findProductivityRecords(db, tenantId),
  );
  return (employee, isoDate) =>
    productivityOn(records.get(employee.id), employee.role, isoDate)
      .productive_percent;
}

export function applyShare(
  hours: number | null,
  percent: number,
): number | null {
  return hours === null ? null : Math.round(hours * percent) / 100;
}

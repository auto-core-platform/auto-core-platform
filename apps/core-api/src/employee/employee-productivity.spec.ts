import { describe, expect, it, jest } from '@jest/globals';
import { EmployeeRole, type Prisma } from '@prisma/client';
import {
  defaultProductivePercent,
  PRODUCTIVITY_BASELINE_DATE,
  productivityOn,
  recordRoleChange,
  setProductivity,
  type ProductivityRecord,
} from './employee-productivity.js';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const ref = { tenantId: 'tenant-1', employeeId: 'emp-1' };

function record(
  effectiveFrom: Date,
  role: EmployeeRole,
  percent: number,
): ProductivityRecord {
  return {
    employee_id: 'emp-1',
    effective_from: effectiveFrom,
    role,
    productive_percent: percent,
  };
}

function txWith(records: ProductivityRecord[]) {
  const table = {
    findMany: jest
      .fn<(args: object) => Promise<ProductivityRecord[]>>()
      .mockResolvedValue(records),
    create: jest.fn<(args: object) => Promise<object>>().mockResolvedValue({}),
    updateMany: jest
      .fn<(args: object) => Promise<{ count: number }>>()
      .mockResolvedValue({ count: 0 }),
  };
  return {
    table,
    tx: { employeeProductivity: table } as unknown as Prisma.TransactionClient,
  };
}

const createdData = (table: ReturnType<typeof txWith>['table']) =>
  table.create.mock.calls.map(([args]) => (args as { data: object }).data);

describe('employee productivity (AUT-3943)', () => {
  it('presets mechanics with 100, apprentices with 50 and others with 0 percent', () => {
    expect(defaultProductivePercent(EmployeeRole.MECHANIC)).toBe(100);
    expect(defaultProductivePercent(EmployeeRole.APPRENTICE)).toBe(50);
    expect(defaultProductivePercent(EmployeeRole.WORKSHOP_MANAGER)).toBe(0);
    expect(defaultProductivePercent(EmployeeRole.DETAILER)).toBe(0);
  });

  it('uses the record in effect on the day, else the current role default', () => {
    const records = [
      record(PRODUCTIVITY_BASELINE_DATE, EmployeeRole.MECHANIC, 100),
      record(day('2026-03-02'), EmployeeRole.SERVICE_ADVISOR, 0),
    ];
    const on = (iso: string) =>
      productivityOn(records, EmployeeRole.SERVICE_ADVISOR, iso);
    expect(on('2026-03-01').productive_percent).toBe(100);
    expect(on('2026-03-02').productive_percent).toBe(0);
    expect(
      productivityOn(undefined, EmployeeRole.APPRENTICE, '2026-03-01'),
    ).toEqual({ role: 'APPRENTICE', productive_percent: 50 });
  });

  it('freezes the past with a baseline before the first role change', async () => {
    const { tx, table } = txWith([]);
    await recordRoleChange(tx, ref, {
      from: EmployeeRole.MECHANIC,
      to: EmployeeRole.SERVICE_ADVISOR,
      today: day('2026-03-02'),
    });
    expect(createdData(table)).toEqual([
      expect.objectContaining({
        tenant_id: 'tenant-1',
        effective_from: PRODUCTIVITY_BASELINE_DATE,
        role: 'MECHANIC',
        productive_percent: 100,
      }),
      expect.objectContaining({
        tenant_id: 'tenant-1',
        effective_from: day('2026-03-02'),
        role: 'SERVICE_ADVISOR',
        productive_percent: 0,
      }),
    ]);
  });

  it('keeps a manual share when both roles have the same preset', async () => {
    const { tx, table } = txWith([
      record(PRODUCTIVITY_BASELINE_DATE, EmployeeRole.WORKSHOP_MANAGER, 80),
    ]);
    await recordRoleChange(tx, ref, {
      from: EmployeeRole.WORKSHOP_MANAGER,
      to: EmployeeRole.OTHER,
      today: day('2026-03-02'),
    });
    expect(createdData(table)).toEqual([
      expect.objectContaining({ role: 'OTHER', productive_percent: 80 }),
    ]);
  });

  it('stores a manual share with the role in effect on its date', async () => {
    const { tx, table } = txWith([
      record(PRODUCTIVITY_BASELINE_DATE, EmployeeRole.MECHANIC, 100),
      record(day('2026-03-02'), EmployeeRole.SERVICE_ADVISOR, 0),
    ]);
    await setProductivity(
      tx,
      ref,
      EmployeeRole.SERVICE_ADVISOR,
      day('2026-02-01'),
      60,
    );
    expect(createdData(table)).toEqual([
      expect.objectContaining({ role: 'MECHANIC', productive_percent: 60 }),
    ]);
  });
});

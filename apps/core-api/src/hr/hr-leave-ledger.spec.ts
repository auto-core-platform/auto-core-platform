import { describe, expect, it, vi } from 'vitest';
import { rescaleLeaveYearEndRecords } from './hr-leave-ledger.js';

describe('rescaleLeaveYearEndRecords (AUT-3093)', () => {
  it('scales carry-overs with their origin years and strikes, tenant-scoped', async () => {
    const carryover = {
      findMany: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([
        {
          id: 'c1',
          year: 2028,
          minutes: 300,
          source_minutes: 400,
          lots: [{ originYear: 2025, minutes: 300 }],
        },
      ]),
      updateMany: vi.fn(),
    };
    const forfeiture = {
      findMany: vi
        .fn<() => Promise<unknown[]>>()
        .mockResolvedValue([{ id: 'f1', minutes: 100 }]),
      updateMany: vi.fn(),
    };

    await rescaleLeaveYearEndRecords(
      {
        employeeLeaveCarryover: carryover,
        employeeLeaveForfeiture: forfeiture,
      } as never,
      'tenant-1',
      'employee-1',
      2027,
      0.5,
    );

    expect(carryover.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', tenant_id: 'tenant-1' },
      data: {
        minutes: 150,
        source_minutes: 200,
        lots: [{ originYear: 2025, minutes: 150 }],
      },
    });
    expect(forfeiture.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', tenant_id: 'tenant-1' },
      data: { minutes: 50 },
    });
  });
});

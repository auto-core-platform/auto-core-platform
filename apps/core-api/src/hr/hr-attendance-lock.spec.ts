import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { lockEmployeeAttendance } from './hr-attendance-lock.js';

describe('lockEmployeeAttendance (AUT-3003)', () => {
  it('keys the lock by tenant and employee', async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: executeRaw,
    } as unknown as Prisma.TransactionClient;

    await lockEmployeeAttendance(tx, 'tenant-a', 'emp-1');
    await lockEmployeeAttendance(tx, 'tenant-b', 'emp-1');

    expect(executeRaw.mock.calls.map((call: unknown[]) => call[1])).toEqual([
      'hr_attendance:tenant-a:emp-1',
      'hr_attendance:tenant-b:emp-1',
    ]);
  });
});

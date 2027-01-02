import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { AttendanceEventType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertCanDeactivate } from './employee-deactivation.guard.js';

const employee = { id: 'e1', name: 'Test Mitarbeiter' };

function prismaWith(
  latest: AttendanceEventType | null,
  openLabor: number,
): PrismaService {
  return {
    attendanceEvent: {
      findFirst: vi.fn().mockResolvedValue(latest ? { type: latest } : null),
    },
    laborEntry: { count: vi.fn().mockResolvedValue(openLabor) },
  } as unknown as PrismaService;
}

describe('assertCanDeactivate (AUT-2590)', () => {
  const states: [string, AttendanceEventType | null, boolean][] = [
    ['CLOCKED_IN', AttendanceEventType.CLOCK_IN, true],
    ['PAUSED', AttendanceEventType.PAUSE, true],
    ['AT_DOCTOR', AttendanceEventType.DOCTOR, true],
    ['CLOCKED_OUT', AttendanceEventType.CLOCK_OUT, false],
    ['no events', null, false],
  ];

  it.each(states)('%s × no open labor', async (_n, latest, blocked) => {
    const call = assertCanDeactivate(
      prismaWith(latest, 0),
      'tenant-1',
      employee,
    );
    if (blocked) {
      await expect(call).rejects.toBeInstanceOf(ConflictException);
      await expect(call).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_CLOCKED_IN', employeeName: employee.name },
      });
    } else {
      await expect(call).resolves.toBeUndefined();
    }
  });

  it.each(states)('%s × open labor always blocks', async (_n, latest) => {
    await expect(
      assertCanDeactivate(prismaWith(latest, 1), 'tenant-1', employee),
    ).rejects.toMatchObject({ response: { code: 'EMPLOYEE_CLOCKED_IN' } });
  });
});

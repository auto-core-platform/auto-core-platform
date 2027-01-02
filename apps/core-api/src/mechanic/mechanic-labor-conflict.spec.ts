import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { rethrowAsRunningLaborConflict } from './mechanic-labor-conflict.js';

const params = { tenantId: 'tenant-1', mechanicId: 'mech-1', taskId: 'task-a' };

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function dbWith(running: { workshop_task_id: string } | null) {
  const findFirst = vi.fn<() => Promise<typeof running>>();
  findFirst.mockResolvedValue(running);
  return { findFirst, db: { laborEntry: { findFirst } } as never };
}

describe('rethrowAsRunningLaborConflict', () => {
  it('answers 422 when the running time is on the requested task', async () => {
    const { db, findFirst } = dbWith({ workshop_task_id: 'task-a' });

    const result = rethrowAsRunningLaborConflict(db, uniqueViolation(), params);

    await expect(result).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'mech-1',
          ended_at: null,
        }),
      }),
    );
  });

  it('answers 409 with the running task when it is another one', async () => {
    const { db } = dbWith({ workshop_task_id: 'task-b' });

    await expect(
      rethrowAsRunningLaborConflict(db, uniqueViolation(), params),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: {
        code: 'LABOR_ENTRY_ALREADY_OPEN',
        runningTaskId: 'task-b',
      },
    });
  });

  it('passes a unique violation through when no time is running', async () => {
    const { db } = dbWith(null);
    const error = uniqueViolation();

    await expect(rethrowAsRunningLaborConflict(db, error, params)).rejects.toBe(
      error,
    );
  });

  it('passes every other error through without a query', async () => {
    const { db, findFirst } = dbWith(null);
    const error = new Error('boom');

    await expect(rethrowAsRunningLaborConflict(db, error, params)).rejects.toBe(
      error,
    );
    expect(findFirst).not.toHaveBeenCalled();
  });
});

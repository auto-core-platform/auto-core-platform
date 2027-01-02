import { describe, expect, it, vi, type Mock } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { WorkshopTaskStatus } from '@prisma/client';
import {
  endRunningLaborForStatusChange,
  WORKSHOP_TASK_LABOR_RUNNING,
} from './workshop-task-running-labor.js';

const base = {
  tenantId: 'tenant-1',
  taskId: 'task-1',
  currentStatus: WorkshopTaskStatus.IN_PROGRESS,
  nextStatus: WorkshopTaskStatus.DONE as WorkshopTaskStatus | undefined,
  endOpenLabor: undefined as boolean | undefined,
};

function txWith(open: Array<{ id: string; employee: { name: string } }>) {
  return {
    laborEntry: {
      findMany: vi.fn().mockResolvedValue(open),
      updateMany: vi.fn().mockResolvedValue({ count: open.length }),
    },
  } as unknown as Prisma.TransactionClient & {
    laborEntry: { findMany: Mock; updateMany: Mock };
  };
}

describe('endRunningLaborForStatusChange (AUT-3185)', () => {
  it('names the mechanic and refuses while time runs and no confirmation was given', async () => {
    const tx = txWith([{ id: 'e1', employee: { name: 'Lukas Hofer' } }]);

    const error = await endRunningLaborForStatusChange(tx, base).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: WORKSHOP_TASK_LABOR_RUNNING,
      mechanicName: 'Lukas Hofer',
    });
    expect(tx.laborEntry.updateMany).not.toHaveBeenCalled();
  });

  it('closes the open entries tenant-scoped when the office confirmed', async () => {
    const tx = txWith([{ id: 'e1', employee: { name: 'Lukas Hofer' } }]);

    await endRunningLaborForStatusChange(tx, { ...base, endOpenLabor: true });

    expect(tx.laborEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          workshop_task_id: 'task-1',
          ended_at: null,
        },
      }),
    );
    expect(tx.laborEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          ended_at: null,
          id: { in: ['e1'] },
        }),
      }),
    );
  });

  it('does nothing when no time runs on the task', async () => {
    const tx = txWith([]);

    await expect(
      endRunningLaborForStatusChange(tx, base),
    ).resolves.toBeUndefined();
    expect(tx.laborEntry.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['status unchanged', { nextStatus: WorkshopTaskStatus.IN_PROGRESS }],
    ['no status in the update', { nextStatus: undefined }],
    [
      'moving to IN_PROGRESS',
      {
        currentStatus: WorkshopTaskStatus.PAUSED,
        nextStatus: WorkshopTaskStatus.IN_PROGRESS,
      },
    ],
  ])('does not look for open time when %s', async (_name, patch) => {
    const tx = txWith([{ id: 'e1', employee: { name: 'Lukas Hofer' } }]);

    await endRunningLaborForStatusChange(tx, { ...base, ...patch });

    expect(tx.laborEntry.findMany).not.toHaveBeenCalled();
  });
});

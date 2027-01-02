import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  requireSafetyDefectAnswer,
  toOpenSafetyDefects,
} from './workshop-safety-defect.js';

describe('requireSafetyDefectAnswer (AUT-3197)', () => {
  const findMany = vi.fn();
  const updateMany = vi.fn();
  const tx = { workshopSafetyDefect: { findMany, updateMany } } as never;
  const actorUserId = () => Promise.resolve('user-1');
  const run = (
    answer?: Parameters<typeof requireSafetyDefectAnswer>[1]['answer'],
  ) =>
    requireSafetyDefectAnswer(tx, {
      tenantId: 't1',
      orderId: 'o1',
      answer,
      actorUserId,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    findMany.mockResolvedValue([{ id: 'd1' }]);
  });

  it('asks for nothing when the order has no open defect', async () => {
    findMany.mockResolvedValue([]);

    await run();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          workshop_order_id: 'o1',
        }),
      }),
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses without an answer', async () => {
    await expect(run()).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses a yes without a name', async () => {
    await expect(
      run({ customerInformed: true, informedName: '  ' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    [{ customerInformed: true, informedName: ' Max Muster ' }, 'Max Muster'],
    [{ customerInformed: false, informedName: 'Max Muster' }, null],
  ])('stores the answer %o with user and time', async (answer, name) => {
    await run(answer);

    expect(updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 't1', id: { in: ['d1'] } },
      data: {
        customer_informed: answer.customerInformed,
        informed_name: name,
        answered_at: expect.any(Date),
        answered_by_user_id: 'user-1',
      },
    });
  });

  it('maps rows for the order payload', () => {
    const createdAt = new Date();
    expect(
      toOpenSafetyDefects([
        {
          id: 'd1',
          workshop_task_id: 'task-1',
          finding_text: 'Traggelenk links ausgeschlagen',
          customer_informed: null,
          createdAt,
        },
      ]),
    ).toEqual([
      {
        id: 'd1',
        workshop_task_id: 'task-1',
        finding_text: 'Traggelenk links ausgeschlagen',
        customer_informed: null,
        created_at: createdAt.toISOString(),
      },
    ]);
  });
});

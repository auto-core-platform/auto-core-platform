import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus, WorkshopTaskStatus } from '@prisma/client';
import { boardNextStepOf } from './workshop-board-next-step.helpers.js';

const order = (
  status: WorkshopOrderStatus,
  taskStatuses: WorkshopTaskStatus[] = [],
  carWithCustomer = false,
) => ({
  status,
  car_with_customer_since: carWithCustomer ? new Date() : null,
  tasks: taskStatuses.map((taskStatus, index) => ({
    id: `task-${index + 1}`,
    status: taskStatus,
  })),
});

const { DONE, IN_PROGRESS, NOT_STARTED } = WorkshopTaskStatus;

describe('boardNextStepOf', () => {
  it('offers accepting a planned order', () => {
    expect(
      boardNextStepOf(order(WorkshopOrderStatus.SCHEDULED, [NOT_STARTED])),
    ).toEqual({
      kind: 'ACCEPT',
      taskId: null,
      blockedReason: null,
      openTaskCount: 1,
    });
  });

  it.each([WorkshopOrderStatus.INTAKE, WorkshopOrderStatus.IN_PROGRESS])(
    'offers finishing a %s order with exactly one open task',
    (status) => {
      expect(boardNextStepOf(order(status, [DONE, IN_PROGRESS]))).toEqual({
        kind: 'FINISH',
        taskId: 'task-2',
        blockedReason: null,
        openTaskCount: 1,
      });
    },
  );

  it.each([
    ['NO_TASKS', [], false],
    ['NO_TASKS', [DONE], false],
    ['OPEN_TASKS', [NOT_STARTED, IN_PROGRESS], false],
    ['CAR_WITH_CUSTOMER', [IN_PROGRESS], true],
  ] as const)('blocks finishing with %s', (reason, statuses, carAway) => {
    const step = boardNextStepOf(
      order(WorkshopOrderStatus.IN_PROGRESS, [...statuses], carAway),
    );
    expect(step).toMatchObject({
      kind: 'FINISH',
      taskId: null,
      blockedReason: reason,
    });
  });

  it.each([
    WorkshopOrderStatus.COMPLETED,
    WorkshopOrderStatus.INVOICED,
    WorkshopOrderStatus.CANCELLED,
  ])('offers no step for a %s order, so invoicing is never a step', (status) => {
    expect(boardNextStepOf(order(status, [DONE]))).toBeNull();
  });
});

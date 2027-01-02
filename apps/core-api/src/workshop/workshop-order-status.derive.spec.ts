import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus, WorkshopTaskStatus } from '@prisma/client';
import { deriveOrderStatus } from './workshop-order.helpers.js';

describe('deriveOrderStatus with start status', () => {
  const { NOT_STARTED, IN_PROGRESS, DONE, WAITING_PARTS, PAUSED } =
    WorkshopTaskStatus;
  const { SCHEDULED, INTAKE, COMPLETED } = WorkshopOrderStatus;

  it.each([
    [[], SCHEDULED, SCHEDULED],
    [[NOT_STARTED], SCHEDULED, SCHEDULED],
    [[NOT_STARTED, IN_PROGRESS], SCHEDULED, WorkshopOrderStatus.IN_PROGRESS],
    [[DONE], SCHEDULED, COMPLETED],
    [[NOT_STARTED, WAITING_PARTS], SCHEDULED, WorkshopOrderStatus.IN_PROGRESS],
    [[NOT_STARTED, PAUSED], SCHEDULED, WorkshopOrderStatus.IN_PROGRESS],
    [[NOT_STARTED], INTAKE, INTAKE],
    [[NOT_STARTED], undefined, INTAKE],
  ] as const)(
    'tasks %j with order %s derive %s',
    (taskStatuses, currentStatus, expected) => {
      expect(deriveOrderStatus([...taskStatuses], currentStatus)).toBe(expected);
    },
  );
});

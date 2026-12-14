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
    [[NOT_STARTED, WAITING_PARTS], SCHEDULED, undefined],
    [[NOT_STARTED, PAUSED], SCHEDULED, undefined],
    [[NOT_STARTED], INTAKE, INTAKE],
    [[NOT_STARTED], undefined, INTAKE],
  ] as const)(
    'tasks %j with order %s derive %s',
    (taskStatuses, currentStatus, expected) => {
      const result = deriveOrderStatus([...taskStatuses], currentStatus);
      if (expected === undefined) {
        // Mixed/blocked tasks are an in-progress order, never a pre-arrival status.
        expect(result).not.toBe(SCHEDULED);
        expect(result).not.toBe(INTAKE);
      } else {
        expect(result).toBe(expected);
      }
    },
  );
});

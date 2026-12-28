import { WorkshopOrderStatus, WorkshopTaskStatus } from '@prisma/client';

export const BOARD_NEXT_STEP_KINDS = ['ACCEPT', 'FINISH'] as const;
export const BOARD_NEXT_STEP_BLOCKS = [
  'NO_TASKS',
  'OPEN_TASKS',
  'CAR_WITH_CUSTOMER',
] as const;

export type BoardNextStep = {
  kind: (typeof BOARD_NEXT_STEP_KINDS)[number];
  taskId: string | null;
  blockedReason: (typeof BOARD_NEXT_STEP_BLOCKS)[number] | null;
  openTaskCount: number;
};

type NextStepOrder = {
  status: WorkshopOrderStatus;
  car_with_customer_since: Date | null;
  tasks: Array<{ id: string; status: WorkshopTaskStatus }>;
};

/**
 * The one status step the board may offer for an order (AUT-3757). A planned order is accepted; an order in the
 * workshop is finished by checking off its last open task. Everything else follows from the work, and no step
 * leads to invoiced.
 */
export function boardNextStepOf(order: NextStepOrder): BoardNextStep | null {
  const open = order.tasks.filter(
    (task) => task.status !== WorkshopTaskStatus.DONE,
  );
  if (order.status === WorkshopOrderStatus.SCHEDULED) {
    return {
      kind: 'ACCEPT',
      taskId: null,
      blockedReason: null,
      openTaskCount: open.length,
    };
  }
  if (
    order.status !== WorkshopOrderStatus.INTAKE &&
    order.status !== WorkshopOrderStatus.IN_PROGRESS
  ) {
    return null;
  }
  const blockedReason = finishBlockOf(order, open.length);
  return {
    kind: 'FINISH',
    taskId: blockedReason === null ? open[0].id : null,
    blockedReason,
    openTaskCount: open.length,
  };
}

function finishBlockOf(
  order: NextStepOrder,
  openTaskCount: number,
): BoardNextStep['blockedReason'] {
  if (openTaskCount === 0) return 'NO_TASKS';
  if (openTaskCount > 1) return 'OPEN_TASKS';
  return order.car_with_customer_since ? 'CAR_WITH_CUSTOMER' : null;
}

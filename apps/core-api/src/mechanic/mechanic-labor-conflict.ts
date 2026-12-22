import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { LABOR_ENTRY_ALREADY_OPEN } from './mechanic-error-codes.js';

/**
 * AUT-3189: a parallel request can pass the pre-checks before the winner commits. The unique index on open
 * labor entries then rejects the second one; answer it like a start while that time is already running.
 */
export async function rethrowAsRunningLaborConflict(
  db: Pick<Prisma.TransactionClient, 'laborEntry'>,
  error: unknown,
  params: { tenantId: string; mechanicId: string; taskId: string },
): Promise<never> {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    throw error;
  }
  const running = await db.laborEntry.findFirst({
    where: {
      tenant_id: params.tenantId,
      employee_id: params.mechanicId,
      ended_at: null,
      workshop_task: { status: WorkshopTaskStatus.IN_PROGRESS },
    },
    select: { workshop_task_id: true },
  });
  if (!running) {
    throw error;
  }
  throw runningLaborConflict(params.taskId, running.workshop_task_id);
}

/** The answer to a start while time is already running: 422 on the requested task, 409 on another one. */
export function runningLaborConflict(
  taskId: string,
  runningTaskId: string,
): UnprocessableEntityException | ConflictException {
  if (runningTaskId === taskId) {
    return new UnprocessableEntityException({
      code: LABOR_ENTRY_ALREADY_OPEN,
      message: 'This task already has an active labor entry.',
      runningTaskId,
    });
  }
  return new ConflictException({
    code: LABOR_ENTRY_ALREADY_OPEN,
    message:
      'The mechanic already has an open labor entry. Use the switch endpoint to change tasks.',
    runningTaskId,
  });
}

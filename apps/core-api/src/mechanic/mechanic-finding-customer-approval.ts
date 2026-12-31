import {
  WorkshopEstimateStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-3196: the customer approved the work of a finding when a line added to the task after the finding is part of
 * the newest decided estimate version of the order, and that decision was an approval. This also covers an advisor
 * who never answers the finding but adds the part by hand and records the approval. Reads ids only, no prices.
 */
export async function isFindingWorkApproved(
  prisma: PrismaService,
  params: {
    tenantId: string;
    taskId: string;
    orderId: string;
    findingSentAt: Date;
    /** AUT-4825: the task the accepted finding created; its lines count too. */
    createdTaskId: string | null;
  },
): Promise<boolean> {
  const { tenantId, taskId, orderId, findingSentAt, createdTaskId } = params;
  const added = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: createdTaskId
        ? { in: [taskId, createdTaskId] }
        : taskId,
      createdAt: { gt: findingSentAt },
    },
    select: { id: true, part_execution_status: true },
  });
  // A withdrawn line keeps its row and stays in the approved snapshot.
  const standing = added.filter(
    (line) =>
      line.part_execution_status !== WorkshopPartLineExecutionStatus.CANCELLED,
  );
  if (standing.length === 0) return false;

  const decided = await prisma.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: tenantId,
      estimate: { workshop_order_id: orderId },
      status: {
        in: [WorkshopEstimateStatus.APPROVED, WorkshopEstimateStatus.DECLINED],
      },
    },
    orderBy: { version: 'desc' },
    select: { status: true, snapshot: true },
  });
  if (decided?.status !== WorkshopEstimateStatus.APPROVED) return false;

  const lines = (
    decided.snapshot as { lines?: Array<{ source_line_id?: string }> } | null
  )?.lines;
  const approvedIds = new Set(lines?.map((line) => line.source_line_id));
  return standing.some((line) => approvedIds.has(line.id));
}

import { WorkshopEstimateStatus } from '@prisma/client';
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
  },
): Promise<boolean> {
  const { tenantId, taskId, orderId, findingSentAt } = params;
  const added = await prisma.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      createdAt: { gt: findingSentAt },
    },
    select: { id: true },
  });
  if (added.length === 0) return false;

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
  return added.some((line) => approvedIds.has(line.id));
}

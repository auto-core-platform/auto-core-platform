import { Logger } from '@nestjs/common';
import type { CloudTasksService } from '../common/services/cloud-tasks.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const logger = new Logger('WorkshopEstimateSignatureWake');

/**
 * The estimate PDF is archived (or failed for good): a signature request that waits for it is brought forward and its
 * dispatch worker is woken, so the customer does not wait for the backoff (ADR-0049 §3.2). Best effort: a lost wake
 * is covered by the backoff and the sync cron, so it never fails the PDF worker.
 */
export async function wakeWaitingSignatureDispatches(
  deps: { prisma: PrismaService; cloudTasks: CloudTasksService },
  tenantId: string,
  versionId: string,
  now = new Date(),
): Promise<void> {
  try {
    const waiting = await deps.prisma.signatureRequest.findMany({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
        status: 'PREPARING',
        next_dispatch_at: { gt: now },
      },
      select: { id: true },
    });
    for (const { id } of waiting) {
      await deps.prisma.signatureRequest.updateMany({
        where: { id, tenant_id: tenantId, status: 'PREPARING' },
        data: { next_dispatch_at: now },
      });
      const targetBaseUrl =
        process.env.CLOUD_TASKS_NOTIFICATION_TARGET_BASE_URL ||
        process.env.CLOUD_TASKS_TARGET_BASE_URL;
      if (deps.cloudTasks.isEnabled() && targetBaseUrl) {
        await deps.cloudTasks.enqueueSignatureDispatch({
          signatureRequestId: id,
          tenantId,
          targetBaseUrl,
        });
      }
    }
  } catch (error) {
    logger.warn(
      `Could not wake waiting signature dispatches for ${versionId}: ${error instanceof Error ? error.name : 'unknown error'}`,
    );
  }
}

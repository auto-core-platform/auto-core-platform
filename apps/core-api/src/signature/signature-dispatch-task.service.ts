import { Injectable } from '@nestjs/common';
import { CloudTasksService } from '../common/services/cloud-tasks.service.js';

/** Wake-up tasks for `signature-dispatch` (ADR-0049 §3.2): a thin wrapper over the shared Cloud Tasks queue. */
@Injectable()
export class SignatureDispatchTaskService {
  constructor(private readonly cloudTasks: CloudTasksService) {}

  isEnabled(): boolean {
    return (
      this.cloudTasks.isEnabled() &&
      Boolean(process.env.CLOUD_TASKS_TARGET_BASE_URL)
    );
  }

  /**
   * Returns false when Cloud Tasks is not configured: the request stays `PREPARING` with `next_dispatch_at` due,
   * and the sync cron re-enqueues it once the queue is available.
   */
  async enqueue(params: {
    signatureRequestId: string;
    tenantId: string;
    delaySeconds?: number;
  }): Promise<boolean> {
    if (!this.isEnabled()) return false;
    await this.cloudTasks.enqueueSignatureDispatch({
      ...params,
      targetBaseUrl: process.env.CLOUD_TASKS_TARGET_BASE_URL as string,
    });
    return true;
  }
}

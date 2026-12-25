import { Injectable, Logger } from '@nestjs/common';
import { enqueueOrGeneratePdf } from '../common/pdf/pdf-generation-dispatch.js';
import { CloudTasksService } from '../common/services/cloud-tasks.service.js';
import { EInvoiceHybridService } from './e-invoice-hybrid.service.js';

/**
 * Asks the PDF worker for the hybrid that a publication is waiting for. A failed request changes
 * nothing: the publication asks again after its recheck delay.
 */
@Injectable()
export class EInvoiceHybridRequest {
  private readonly logger = new Logger(EInvoiceHybridRequest.name);

  constructor(
    private readonly cloudTasks: CloudTasksService,
    private readonly hybrids: EInvoiceHybridService,
  ) {}

  async request(tenantId: string, documentId: string): Promise<void> {
    try {
      await enqueueOrGeneratePdf({
        kind: 'e-invoice-hybrid',
        resourceId: documentId,
        resourceName: 'e-invoice hybrid',
        tenantId,
        targetBaseUrl: process.env.CLOUD_TASKS_TARGET_BASE_URL ?? '',
        cloudTasks: this.cloudTasks,
        nodeEnv: process.env.NODE_ENV,
        logger: this.logger,
        clearError: () => Promise.resolve(),
        generateInline: () => this.hybrids.buildHybrid(tenantId, documentId),
        storeEnqueueError: () => Promise.resolve(),
      });
    } catch {
      // Correlation ID and status only: a message may carry document content.
      this.logger.warn(
        `E-invoice hybrid not built yet: document ${documentId}, will be requested again.`,
      );
    }
  }
}

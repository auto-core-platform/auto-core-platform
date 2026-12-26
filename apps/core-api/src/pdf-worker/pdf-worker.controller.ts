import { Controller, HttpException, Logger, Param, Post } from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import * as Sentry from '@sentry/node';
import { PdfWorker } from '../common/pdf/pdf-worker.decorator.js';
import { CreditNotePdfService } from '../credit-notes/credit-note-pdf.service.js';
import { EInvoiceHybridService } from '../e-invoice/e-invoice-hybrid.service.js';
import { DunningNoticePdfService } from '../finance/dunning/notice/pdf/dunning-notice-pdf.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { InvoicePdfService } from '../invoices/invoice-pdf.service.js';
import { TyreReceiptService } from '../tyre-storage/receipt/tyre-receipt.service.js';
import { VehicleSaleKaufvertragPdfService } from '../vehicle-stock/kaufvertrag/kaufvertrag-pdf.service.js';
import { WarrantyClaimPdfService } from '../warranty-claim/warranty-claim-pdf.service.js';
import { WorkshopEstimatePdfService } from '../workshop/workshop-estimate-pdf.service.js';
import { WorkshopPdfService } from '../workshop/workshop-pdf.service.js';

function handleNonRetryablePdfWorkerError(params: {
  label: string;
  tagKey: string;
  id: string;
  error: unknown;
  logger: Logger;
}): void {
  const { label, tagKey, id, error, logger } = params;
  const isNonRetryable =
    error instanceof HttpException && error.getStatus() < 500;
  if (!isNonRetryable) {
    throw error;
  }

  const message = error instanceof Error ? error.message : String(error);
  logger.warn(
    `Dropping non-retryable ${label} PDF worker error (${tagKey}=${id}): ${message}`,
  );
  Sentry.captureException(error, {
    level: 'warning',
    tags: { [tagKey]: id, operation: 'pdf.worker' },
  });
}

@Controller()
export class PdfWorkerController {
  private readonly logger = new Logger(PdfWorkerController.name);

  constructor(
    private readonly invoicePdfService: InvoicePdfService,
    private readonly creditNotePdfService: CreditNotePdfService,
    private readonly workshopPdfService: WorkshopPdfService,
    private readonly workshopEstimatePdfService: WorkshopEstimatePdfService,
    private readonly warrantyClaimPdfService: WarrantyClaimPdfService,
    private readonly kaufvertragPdfService: VehicleSaleKaufvertragPdfService,
    private readonly tyreReceiptService: TyreReceiptService,
    private readonly eInvoiceHybridService: EInvoiceHybridService,
    private readonly tenantContext: TenantContextService,
    private readonly dunningNoticePdfService: DunningNoticePdfService,
  ) {}

  @Post('e-invoices/:id/hybrid/worker')
  @PdfWorker('e-invoice-hybrid')
  async generateEInvoiceHybrid(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.eInvoiceHybridService.buildHybrid(
        await this.tenantContext.getTenantId(),
        id,
      );
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'e-invoice hybrid',
        tagKey: 'eInvoiceDocumentId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('finance/dunning/notices/:id/pdf/worker')
  @PdfWorker('dunning-notice')
  async generateDunningNoticePdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.dunningNoticePdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'dunning notice',
        tagKey: 'dunningNoticeId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('invoices/:id/pdf/worker')
  @PdfWorker('invoice')
  async generateInvoicePdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.invoicePdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'invoice',
        tagKey: 'invoiceId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('credit-notes/:id/pdf/worker')
  @PdfWorker('credit-note')
  async generateCreditNotePdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.creditNotePdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'credit note',
        tagKey: 'creditNoteId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('workshop/orders/:id/pdf/worker')
  @PdfWorker('workshop-order')
  async generateWorkshopOrderPdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.workshopPdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'workshop order',
        tagKey: 'workshopOrderId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('workshop/estimates/:id/pdf/worker')
  @PdfWorker('workshop-estimate')
  async generateWorkshopEstimatePdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.workshopEstimatePdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'workshop estimate',
        tagKey: 'versionId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('workshop/orders/:orderId/warranty-claims/:id/pdf/worker')
  @PdfWorker('warranty-claim')
  async generateWarrantyClaimPdf(
    @Param('orderId', ResourceIdPipe) orderId: string,
    @Param('id', ResourceIdPipe) claimId: string,
  ) {
    try {
      await this.warrantyClaimPdfService.generateNow(orderId, claimId);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'warranty claim',
        tagKey: 'claimId',
        id: claimId,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('tyre-sets/events/:id/receipt/worker')
  @PdfWorker('tyre-receipt')
  async generateTyreReceiptPdf(@Param('id', ResourceIdPipe) id: string) {
    try {
      await this.tyreReceiptService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'tyre receipt',
        tagKey: 'tyreSetEventId',
        id,
        error,
        logger: this.logger,
      });
    }
  }

  @Post('vehicle-sales/:id/kaufvertrag/pdf/worker')
  @PdfWorker('vehicle-sale-kaufvertrag')
  async generateKaufvertragPdf(@Param('id') id: string) {
    try {
      await this.kaufvertragPdfService.generateNow(id);
    } catch (error) {
      handleNonRetryablePdfWorkerError({
        label: 'Kaufvertrag',
        tagKey: 'vehicleSaleId',
        id,
        error,
        logger: this.logger,
      });
    }
  }
}

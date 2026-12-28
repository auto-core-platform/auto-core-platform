import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { Module } from '@nestjs/common';
import { EInvoiceArchiveReader } from '../e-invoice/e-invoice-archive.reader.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InvoicePdfService } from './invoice-pdf.service.js';
import { InvoicePreviewService } from './invoice-preview.service.js';
import { InvoicePreviewThrottlerGuard } from './invoice-preview.throttling.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { InvoiceWorkshopDraftProposeService } from './invoice-workshop-draft-propose.service.js';
import { InternalOrderCloseService } from './internal-order-close.service.js';
import { OrderCostBearerSummaryService } from './order-cost-bearer-summary.service.js';
import { InvoiceTaxCaseService } from './tax-case/invoice-tax-case.service.js';
import { WarrantyPayerOptionsService } from './warranty-payer-options.service.js';
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { InvoiceDeliveryController } from './delivery/invoice-delivery.controller.js';
import { InvoiceDeliveryService } from './delivery/invoice-delivery.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { EInvoiceValidator } from '../e-invoice/e-invoice-validator.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    DocumentBrandingModule,
    AuditModule,
    DomainEventStoreModule,
    NotificationSenderModule,
  ],
  controllers: [InvoicesController, InvoiceDeliveryController],
  providers: [
    InvoicesService,
    InvoicePdfService,
    InvoiceDeliveryService,
    InvoicePdfRenderer,
    InvoicePreviewService,
    InvoicePreviewThrottlerGuard,
    OrderCostBearerSummaryService,
    WarrantyPayerOptionsService,
    InternalOrderCloseService,
    InvoiceSnapshotCommitService,
    InvoiceWorkshopDraftProposeService,
    InvoiceTaxCaseService,
    EInvoiceIssuanceService,
    EInvoiceValidator,
    EInvoiceArchiveReader,
  ],
  exports: [
    InvoicesService,
    EInvoiceIssuanceService,
    InvoiceSnapshotCommitService,
    InvoiceWorkshopDraftProposeService,
  ],
})
export class InvoicesModule {}

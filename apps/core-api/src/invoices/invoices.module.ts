import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { Module } from '@nestjs/common';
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
import { OrderCostBearerSummaryService } from './order-cost-bearer-summary.service.js';
import { AuditModule } from '../audit/audit.module.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    DocumentBrandingModule,
    AuditModule,
    DomainEventStoreModule,
  ],
  controllers: [InvoicesController],
  providers: [
    InvoicesService,
    InvoicePdfService,
    InvoicePdfRenderer,
    InvoicePreviewService,
    InvoicePreviewThrottlerGuard,
    OrderCostBearerSummaryService,
    InvoiceSnapshotCommitService,
    InvoiceWorkshopDraftProposeService,
  ],
  exports: [
    InvoicesService,
    InvoiceSnapshotCommitService,
    InvoiceWorkshopDraftProposeService,
  ],
})
export class InvoicesModule {}

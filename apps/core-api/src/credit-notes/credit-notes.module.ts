import { Module } from '@nestjs/common';
import { EInvoiceArchiveReader } from '../e-invoice/e-invoice-archive.reader.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { CommonModule } from '../common/index.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CreditNoteListService } from './credit-note-list.service.js';
import { CreditNoteRequestsController } from './credit-note-requests.controller.js';
import { CreditNoteRequestsService } from './credit-note-requests.service.js';
import { CreditNotePdfService } from './credit-note-pdf.service.js';
import {
  CreditNotesController,
  InvoiceCreditNotesController,
} from './credit-notes.controller.js';
import { CreditNoteReversalController } from './credit-note-reversal.controller.js';
import { CreditNoteReversalService } from './credit-note-reversal.service.js';
import { CreditNotesService } from './credit-notes.service.js';
import { DownPaymentCancellationService } from './down-payment-cancellation.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    DocumentBrandingModule,
    DomainEventStoreModule,
    InvoicesModule,
    ScopeContextModule,
  ],
  controllers: [
    CreditNotesController,
    InvoiceCreditNotesController,
    CreditNoteReversalController,
    CreditNoteRequestsController,
  ],
  providers: [
    CreditNotesService,
    CreditNoteRequestsService,
    CreditNoteListService,
    CreditNotePdfService,
    CreditNoteReversalService,
    InvoicePdfRenderer,
    EInvoiceArchiveReader,
    DownPaymentCancellationService,
  ],
  exports: [CreditNotesService, DownPaymentCancellationService],
})
export class CreditNotesModule {}

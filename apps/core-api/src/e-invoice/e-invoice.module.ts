import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { EInvoiceHybridRequest } from './e-invoice-hybrid.request.js';
import { EInvoiceHybridService } from './e-invoice-hybrid.service.js';
import { EInvoicePublicationService } from './e-invoice-publication.service.js';
import { EInvoiceRecipientService } from './e-invoice-recipient.service.js';
import { EInvoiceSellerService } from './e-invoice-seller.service.js';
import { EInvoiceController } from './e-invoice.controller.js';

@Module({
  imports: [PrismaModule, CommonModule, AuditModule, DocumentBrandingModule],
  controllers: [EInvoiceController],
  providers: [
    EInvoiceSellerService,
    EInvoiceRecipientService,
    EInvoicePublicationService,
    EInvoiceHybridRequest,
    EInvoiceHybridService,
    InvoicePdfRenderer,
  ],
})
export class EInvoiceModule {}

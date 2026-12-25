import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InvoicePdfRenderer } from '../invoices/invoice-pdf.renderer.js';
import { EInvoiceHybridRequest } from './e-invoice-hybrid.request.js';
import { EInvoiceHybridService } from './e-invoice-hybrid.service.js';
import { EInvoicePublicationService } from './e-invoice-publication.service.js';
import { EInvoiceRecipientService } from './e-invoice-recipient.service.js';
import { EInvoiceSellerService } from './e-invoice-seller.service.js';
import { EInvoiceController } from './e-invoice.controller.js';

@Module({
  imports: [PrismaModule, CommonModule, AuditModule],
  controllers: [EInvoiceController],
  providers: [
    EInvoiceSellerService,
    EInvoiceRecipientService,
    EInvoicePublicationService,
    EInvoiceHybridRequest,
    EInvoiceHybridService,
    InvoicePdfRenderer,
    DocumentBrandingAssetStorage,
  ],
})
export class EInvoiceModule {}

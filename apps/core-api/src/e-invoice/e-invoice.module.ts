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
import { NotificationSenderModule } from '../notifications/notification-sender.module.js';
import { EInvoiceArchiveReader } from './e-invoice-archive.reader.js';
import { EInvoiceDeliveryService } from './e-invoice-delivery.service.js';
import { EInvoiceStatusService } from './e-invoice-status.service.js';
import {
  CreditNoteEInvoiceController,
  InvoiceEInvoiceController,
} from './e-invoice-document.controller.js';
import { SupplierEInvoiceCheckService } from './inbound/supplier-e-invoice-check.service.js';
import { SupplierEInvoiceValidator } from './inbound/supplier-e-invoice-validator.js';
import { SupplierEInvoiceController } from './inbound/supplier-e-invoice.controller.js';
import { SupplierEInvoiceService } from './inbound/supplier-e-invoice.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    AuditModule,
    DocumentBrandingModule,
    NotificationSenderModule,
  ],
  controllers: [
    EInvoiceController,
    InvoiceEInvoiceController,
    CreditNoteEInvoiceController,
    SupplierEInvoiceController,
  ],
  providers: [
    EInvoiceSellerService,
    EInvoiceRecipientService,
    EInvoicePublicationService,
    EInvoiceHybridRequest,
    EInvoiceHybridService,
    InvoicePdfRenderer,
    EInvoiceArchiveReader,
    EInvoiceDeliveryService,
    EInvoiceStatusService,
    SupplierEInvoiceService,
    SupplierEInvoiceCheckService,
    SupplierEInvoiceValidator,
  ],
})
export class EInvoiceModule {}

import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PurchaseModule } from '../purchase/purchase.module.js';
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
import { SupplierEInvoiceAccess } from './inbound/supplier-e-invoice-access.js';
import { SupplierEInvoiceAttachService } from './inbound/supplier-e-invoice-attach.service.js';
import { SupplierEInvoiceCheckService } from './inbound/supplier-e-invoice-check.service.js';
import { SupplierEInvoiceComparisonService } from './inbound/supplier-e-invoice-comparison.service.js';
import { SupplierEInvoiceDraftService } from './inbound/supplier-e-invoice-draft.service.js';
import { SupplierEInvoiceListService } from './inbound/supplier-e-invoice-list.service.js';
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
    PurchaseModule,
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
    SupplierEInvoiceAccess,
    SupplierEInvoiceAttachService,
    SupplierEInvoiceCheckService,
    SupplierEInvoiceComparisonService,
    SupplierEInvoiceDraftService,
    SupplierEInvoiceListService,
    SupplierEInvoiceValidator,
  ],
})
export class EInvoiceModule {}

import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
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
  ],
})
export class EInvoiceModule {}

import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { ScopeContextModule } from '../../auth/scope-context/scope-context.module.js';
import { InvoicesModule } from '../../invoices/invoices.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { CollectiveInvoiceOverviewService } from './collective-invoice-overview.service.js';
import { CollectiveInvoiceRecipientService } from './collective-invoice-recipient.service.js';
import { CollectiveInvoiceController } from './collective-invoice.controller.js';
import { CollectiveInvoiceService } from './collective-invoice.service.js';

/** AUT-4537: monthly invoice over the delivery notes of counter sales. */
@Module({
  imports: [PrismaModule, ScopeContextModule, AuditModule, InvoicesModule],
  controllers: [CollectiveInvoiceController],
  providers: [
    CollectiveInvoiceService,
    CollectiveInvoiceOverviewService,
    CollectiveInvoiceRecipientService,
  ],
})
export class CollectiveInvoiceModule {}

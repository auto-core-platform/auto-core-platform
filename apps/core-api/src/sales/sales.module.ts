import { Module } from '@nestjs/common';
import { SalesService } from './sales.service.js';
import { SalesController } from './sales.controller.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { InvoiceReadScopeService } from './invoice-read-scope.service.js';
import { InvoiceListService } from './invoice-list.service.js';
import { InvoiceBacklogService } from './invoice-backlog.service.js';
import { InvoiceFinalizationService } from './invoice-finalization.service.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { FreeInvoiceController } from './free-invoice.controller.js';
import { FreeInvoiceService } from './free-invoice.service.js';

@Module({
  imports: [
    ScopeContextModule,
    InventoryModule,
    PrismaModule,
    InvoicesModule,
    AuditModule,
  ],
  controllers: [SalesController, FreeInvoiceController],
  providers: [
    SalesService,
    InvoiceFinalizationService,
    InvoiceListService,
    InvoiceReadScopeService,
    InvoiceBacklogService,
    FreeInvoiceService,
  ],
})
export class SalesModule {}

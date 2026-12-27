import { Module } from '@nestjs/common';
import { ScopeContextModule } from '../../auth/scope-context/scope-context.module.js';
import { SalesOrderService } from './sales-order.service.js';
import { SalesOrderListService } from './sales-order-list.service.js';
import { SalesOrderController } from './sales-order.controller.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { FinanceModule } from '../../finance/finance.module.js';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { CustomerCreateIdempotencyService } from '../../customer/customer-create-idempotency.service.js';
import { SalesPickModule } from './sales-pick.module.js';
import { AuditModule } from '../../audit/audit.module.js';
import { CreditNotesModule } from '../../credit-notes/credit-notes.module.js';
import { SalesOrderPartsService } from './sales-order-parts.service.js';
import { NotificationSenderModule } from '../../notifications/notification-sender.module.js';
import { SalesQuoteController } from './sales-quote.controller.js';
import { SalesQuoteService } from './sales-quote.service.js';
import { SalesOrderDocumentController } from './sales-order-document.controller.js';
import { SalesOrderDocumentService } from './sales-order-document.service.js';
import { DocumentBrandingModule } from '../../document-branding/document-branding.module.js';
import { CommonModule } from '../../common/common.module.js';

@Module({
  imports: [
    PrismaModule,
    FinanceModule,
    InventoryModule,
    ScopeContextModule,
    AuditModule,
    SalesPickModule,
    CreditNotesModule,
    NotificationSenderModule,
    DocumentBrandingModule,
    CommonModule,
  ],
  controllers: [
    SalesOrderController,
    SalesOrderDocumentController,
    SalesQuoteController,
  ],
  providers: [
    SalesOrderService,
    SalesOrderListService,
    SalesOrderPartsService,
    SalesQuoteService,
    SalesOrderDocumentService,
    CustomerCreateIdempotencyService,
  ],
  exports: [SalesOrderService, SalesPickModule],
})
export class SalesOrderModule {}

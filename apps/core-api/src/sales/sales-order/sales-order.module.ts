import { Module } from '@nestjs/common';
import { ScopeContextModule } from '../../auth/scope-context/scope-context.module.js';
import { SalesOrderService } from './sales-order.service.js';
import { SalesOrderListService } from './sales-order-list.service.js';
import { SalesOrderController } from './sales-order.controller.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { FinanceModule } from '../../finance/finance.module.js';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { CustomerCreateIdempotencyService } from '../../customer/customer-create-idempotency.service.js';
import { SalesPickService } from './sales-pick.service.js';
import { AuditModule } from '../../audit/audit.module.js';
import { SalesOrderPartsService } from './sales-order-parts.service.js';

@Module({
  imports: [
    PrismaModule,
    FinanceModule,
    InventoryModule,
    ScopeContextModule,
    AuditModule,
  ],
  controllers: [SalesOrderController],
  providers: [
    SalesOrderService,
    SalesOrderListService,
    SalesPickService,
    SalesOrderPartsService,
    CustomerCreateIdempotencyService,
  ],
  exports: [SalesOrderService, SalesPickService],
})
export class SalesOrderModule {}

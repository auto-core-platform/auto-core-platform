import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module.js';
import { ScopeContextModule } from '../../auth/scope-context/scope-context.module.js';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SalesDeliveryController } from './sales-delivery.controller.js';
import { SalesDeliveryReturnService } from './sales-delivery-return.service.js';
import { SalesDeliveryService } from './sales-delivery.service.js';

/** AUT-4530: counter handover with a delivery note, and the return before billing (AUT-4534). */
@Module({
  imports: [PrismaModule, InventoryModule, ScopeContextModule, AuditModule],
  controllers: [SalesDeliveryController],
  providers: [SalesDeliveryService, SalesDeliveryReturnService],
})
export class SalesDeliveryModule {}

import { Module } from '@nestjs/common';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { InventoryCountController } from './inventory-count.controller.js';
import { InventoryCountCostService } from './inventory-count-cost.service.js';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';
import { InventoryCountCursorListService } from './inventory-count-cursor-list.service.js';
import { InventoryCountProtocolService } from './inventory-count-protocol.service.js';
import { InventoryCountService } from './inventory-count.service.js';

@Module({
  imports: [PrismaModule, AuditModule, InventoryModule, ScopeContextModule],
  controllers: [InventoryCountController],
  providers: [
    InventoryCountService,
    InventoryCountPostingService,
    InventoryCountCostService,
    InventoryCountCursorListService,
    InventoryCountProtocolService,
  ],
})
export class InventoryCountModule {}

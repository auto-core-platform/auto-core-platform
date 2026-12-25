import { Module } from '@nestjs/common';
import { InventoryModule } from '../../inventory/inventory.module.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SalesPickService } from './sales-pick.service.js';

/** Without routes, so goods receipt can reserve for sales orders without pulling in the sales order module. */
@Module({
  imports: [PrismaModule, InventoryModule],
  providers: [SalesPickService],
  exports: [SalesPickService],
})
export class SalesPickModule {}

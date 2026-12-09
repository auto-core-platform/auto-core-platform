import { Module } from '@nestjs/common';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StockTransferController } from './stock-transfer.controller.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import { StockTransferHistoryService } from './stock-transfer-history.service.js';
import { StockTransferService } from './stock-transfer.service.js';

@Module({
  imports: [
    PrismaModule,
    InventoryModule,
    DashboardRealtimeModule,
    NotificationsModule,
  ],
  controllers: [StockTransferController],
  providers: [
    StockTransferService,
    StockTransferAccessService,
    StockTransferHistoryService,
  ],
  exports: [StockTransferService],
})
export class StockTransferModule {}

import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PushModule } from '../push/push.module.js';
import { StockTransferController } from './stock-transfer.controller.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import { StockTransferDocumentService } from './stock-transfer-document.service.js';
import { StockTransferHistoryService } from './stock-transfer-history.service.js';
import { StockTransferReservationExpiryService } from './stock-transfer-reservation-expiry.service.js';
import { StockTransferService } from './stock-transfer.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    InventoryModule,
    DashboardRealtimeModule,
    NotificationsModule,
    PushModule,
  ],
  controllers: [StockTransferController],
  providers: [
    StockTransferService,
    StockTransferAccessService,
    StockTransferHistoryService,
    StockTransferDocumentService,
    StockTransferReservationExpiryService,
  ],
  exports: [StockTransferService],
})
export class StockTransferModule {}

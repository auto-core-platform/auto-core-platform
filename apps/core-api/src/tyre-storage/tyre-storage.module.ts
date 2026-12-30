import { TyreSetMechanicService } from './tyre-set-mechanic.service.js';
import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { DocumentBrandingModule } from '../document-branding/document-branding.module.js';
import { TyreReceiptController } from './receipt/tyre-receipt.controller.js';
import { TyreReceiptLegalConfig } from './receipt/tyre-receipt.legal-config.js';
import { TyreReceiptRenderer } from './receipt/tyre-receipt.renderer.js';
import { TyreReceiptService } from './receipt/tyre-receipt.service.js';
import { TyreStorageController } from './tyre-storage.controller.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { TyreSetListReadService } from './tyre-set-list-read.service.js';
import { TyreOutboundAssignmentController } from './tyre-outbound-assignment.controller.js';
import { TyreOutboundAssignmentService } from './tyre-outbound-assignment.service.js';
import { TyrePrepareService } from './tyre-prepare.service.js';
import { TyreSetResolveService } from './tyre-set-resolve.service.js';
import { TyreSetResolveThrottlerGuard } from './tyre-set-resolve.throttling.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { TyreScannerReadingService } from './tyre-scanner-reading.service.js';
import { TyreSwapReminderService } from './tyre-swap-reminder.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TyreStorageService } from './tyre-storage.service.js';
import { TyreDisposalService } from './tyre-disposal.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { TyreSwapService } from './tyre-swap.service.js';
import { TyreSetElsewhereService } from './tyre-set-elsewhere.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    SiteModule,
    ScopeContextModule,
    DocumentBrandingModule,
    DashboardRealtimeModule,
    NotificationsModule,
  ],
  controllers: [
    TyreStorageController,
    TyreReceiptController,
    TyreOutboundAssignmentController,
  ],
  providers: [
    TyreStorageService,
    TyreDisposalService,
    MechanicMediaStorage,
    TyreSwapService,
    TyreSwapReminderService,
    TyrePrepareService,
    TyreOutboundAssignmentService,
    TyreSetResolveService,
    TyreSetMechanicService,
    TyreSetElsewhereService,
    TyreSetResolveThrottlerGuard,
    TyreSetListReadService,
    TyreSetCursorListService,
    TyreStorageClock,
    TyreScannerReadingService,
    TyreReceiptService,
    TyreReceiptRenderer,
    TyreReceiptLegalConfig,
  ],
  exports: [
    TyreStorageService,
    TyreSetListReadService,
    TyreStorageClock,
    TyreScannerReadingService,
  ],
})
export class TyreStorageModule {}

import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { TyreStorageController } from './tyre-storage.controller.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { TyreSetListReadService } from './tyre-set-list-read.service.js';
import { TyrePrepareService } from './tyre-prepare.service.js';
import { TyreSetResolveService } from './tyre-set-resolve.service.js';
import { TyreSetResolveThrottlerGuard } from './tyre-set-resolve.throttling.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { TyreScannerReadingService } from './tyre-scanner-reading.service.js';
import { TyreStorageService } from './tyre-storage.service.js';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    SiteModule,
    ScopeContextModule,
    DashboardRealtimeModule,
  ],
  controllers: [TyreStorageController],
  providers: [
    TyreStorageService,
    TyrePrepareService,
    TyreSetResolveService,
    TyreSetResolveThrottlerGuard,
    TyreSetListReadService,
    TyreSetCursorListService,
    TyreStorageClock,
    TyreScannerReadingService,
  ],
  exports: [
    TyreStorageService,
    TyreSetListReadService,
    TyreStorageClock,
    TyreScannerReadingService,
  ],
})
export class TyreStorageModule {}

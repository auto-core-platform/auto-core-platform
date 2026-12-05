import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { TyreStorageController } from './tyre-storage.controller.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { TyreSetListReadService } from './tyre-set-list-read.service.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';
import { TyreStorageService } from './tyre-storage.service.js';

@Module({
  imports: [PrismaModule, CommonModule, SiteModule, ScopeContextModule],
  controllers: [TyreStorageController],
  providers: [
    TyreStorageService,
    TyreSetListReadService,
    TyreSetCursorListService,
    TyreStorageClock,
  ],
  exports: [TyreStorageService, TyreSetListReadService, TyreStorageClock],
})
export class TyreStorageModule {}

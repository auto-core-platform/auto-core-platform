import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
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
import { TyreStorageService } from './tyre-storage.service.js';

@Module({
  imports: [PrismaModule, CommonModule, SiteModule, DocumentBrandingModule],
  controllers: [TyreStorageController, TyreReceiptController],
  providers: [
    TyreStorageService,
    TyreSetListReadService,
    TyreStorageClock,
    TyreReceiptService,
    TyreReceiptRenderer,
    TyreReceiptLegalConfig,
  ],
  exports: [TyreStorageService, TyreSetListReadService, TyreStorageClock],
})
export class TyreStorageModule {}

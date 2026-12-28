import { Module } from '@nestjs/common';
import { VendorService } from './vendor.service.js';
import { VendorPayablesService } from './vendor-payables.service.js';
import { VendorListService } from './vendor-list.service.js';
import { VendorController } from './vendor.controller.js';
import { VendorArticleService } from './vendor-article.service.js';
import { VendorArticleController } from './vendor-article.controller.js';
import { AuditModule } from '../audit/audit.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';

@Module({
  imports: [PrismaModule, ScopeContextModule, AuditModule],
  controllers: [VendorController, VendorArticleController],
  providers: [
    VendorService,
    VendorListService,
    VendorPayablesService,
    VendorArticleService,
  ],
})
export class VendorModule {}

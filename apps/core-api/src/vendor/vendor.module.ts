import { Module } from '@nestjs/common';
import { VendorService } from './vendor.service.js';
import { VendorPayablesService } from './vendor-payables.service.js';
import { VendorListService } from './vendor-list.service.js';
import { VendorController } from './vendor.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScopeContextModule } from '../auth/scope-context/scope-context.module.js';

@Module({
  imports: [PrismaModule, ScopeContextModule],
  controllers: [VendorController],
  providers: [VendorService, VendorListService, VendorPayablesService],
})
export class VendorModule {}

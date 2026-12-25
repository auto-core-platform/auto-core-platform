import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PriceImportController } from './import/price-import.controller.js';
import { PriceImportService } from './import/price-import.service.js';
import { PartsPricingController } from './parts-pricing.controller.js';
import { PartsPricingService } from './parts-pricing.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [PartsPricingController, PriceImportController],
  providers: [PartsPricingService, PriceImportService],
})
export class PartsPricingModule {}

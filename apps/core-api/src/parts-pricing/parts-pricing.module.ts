import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PartsPricingController } from './parts-pricing.controller.js';
import { PartsPricingService } from './parts-pricing.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [PartsPricingController],
  providers: [PartsPricingService],
})
export class PartsPricingModule {}

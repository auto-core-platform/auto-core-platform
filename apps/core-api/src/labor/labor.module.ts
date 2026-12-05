import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LaborController } from './labor.controller.js';
import { LaborService } from './labor.service.js';
import { LaborCategoryService } from './labor-category.service.js';
import { LaborPriceGroupService } from './labor-price-group.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [LaborController],
  providers: [LaborService, LaborCategoryService, LaborPriceGroupService],
})
export class LaborModule {}

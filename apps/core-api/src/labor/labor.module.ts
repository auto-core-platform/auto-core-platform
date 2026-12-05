import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LaborController } from './labor.controller.js';
import { LaborService } from './labor.service.js';
import { LaborPackageController } from './labor-package.controller.js';
import { LaborPackageService } from './package/labor-package.service.js';
import { LaborCategoryService } from './labor-category.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [LaborController, LaborPackageController],
  providers: [LaborService, LaborCategoryService, LaborPackageService],
})
export class LaborModule {}

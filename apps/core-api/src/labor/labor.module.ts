import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopPackageLineService } from '../workshop/workshop-package-line.service.js';
import { WorkshopPackageLineController } from './workshop-package-line.controller.js';
import { LaborController } from './labor.controller.js';
import { LaborService } from './labor.service.js';
import { LaborPackageController } from './labor-package.controller.js';
import { LaborPackageService } from './package/labor-package.service.js';
import { LaborCategoryService } from './labor-category.service.js';
import { LaborPriceGroupService } from './labor-price-group.service.js';
import { LaborCostRateAccess } from './labor-cost-rate-access.js';
import { VehicleCostVisibility } from '../vehicle-stock/vehicle-cost-visibility.js';

@Module({
  imports: [PrismaModule, InventoryModule],
  controllers: [
    LaborController,
    LaborPackageController,
    WorkshopPackageLineController,
  ],
  providers: [
    LaborService,
    LaborCategoryService,
    LaborPackageService,
    WorkshopPackageLineService,
    LaborPriceGroupService,
    VehicleCostVisibility,
    LaborCostRateAccess,
  ],
})
export class LaborModule {}

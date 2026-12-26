import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { VehicleStockModule } from '../../vehicle-stock/vehicle-stock.module.js';
import { FinanceModule } from '../finance.module.js';
import { GrossProfitController } from './gross-profit.controller.js';
import { GrossProfitService } from './gross-profit.service.js';

@Module({
  imports: [PrismaModule, FinanceModule, VehicleStockModule],
  controllers: [GrossProfitController],
  providers: [GrossProfitService],
})
export class GrossProfitModule {}

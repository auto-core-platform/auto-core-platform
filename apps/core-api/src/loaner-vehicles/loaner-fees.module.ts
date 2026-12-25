import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SalesOrderModule } from '../sales/sales-order/sales-order.module.js';
import { LoanerFeesController } from './loaner-fees.controller.js';
import { LoanerFeesService } from './loaner-fees.service.js';
import { LoanerVehiclesModule } from './loaner-vehicles.module.js';

@Module({
  imports: [PrismaModule, LoanerVehiclesModule, SalesOrderModule],
  controllers: [LoanerFeesController],
  providers: [LoanerFeesService],
})
export class LoanerFeesModule {}

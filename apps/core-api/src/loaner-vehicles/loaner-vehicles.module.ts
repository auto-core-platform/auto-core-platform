import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LoanerBookingsController } from './loaner-bookings.controller.js';
import { LoanerDriverRecordsController } from './loaner-driver-records.controller.js';
import { LoanerDriverRecordsService } from './loaner-driver-records.service.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import { LoanerVehiclesController } from './loaner-vehicles.controller.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [
    LoanerVehiclesController,
    LoanerBookingsController,
    LoanerDriverRecordsController,
  ],
  providers: [
    LoanerVehiclesService,
    LoanerVehiclesAuthorization,
    LoanerDriverRecordsService,
  ],
  exports: [LoanerVehiclesService, LoanerVehiclesAuthorization],
})
export class LoanerVehiclesModule {}

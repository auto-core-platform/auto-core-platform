import { Module } from '@nestjs/common';
import { CommonModule } from '../common/common.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LoanerChargeSettingsController } from './loaner-charge-settings.controller.js';
import { LoanerChargeSettingsService } from './loaner-charge-settings.service.js';
import { LoanerChargesService } from './loaner-charges.service.js';
import { LoanerDamageRepairService } from './loaner-damage-repair.service.js';
import { LoanerBookingsController } from './loaner-bookings.controller.js';
import { LoanerDriverRecordsController } from './loaner-driver-records.controller.js';
import { LoanerDriverRecordsService } from './loaner-driver-records.service.js';
import {
  LoanerProtocolController,
  LoanerTermsController,
} from './loaner-protocol.controller.js';
import { LoanerProtocolService } from './loaner-protocol.service.js';
import { LoanerTermsService } from './loaner-terms.service.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';
import { LoanerVehiclesController } from './loaner-vehicles.controller.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

@Module({
  imports: [PrismaModule, CommonModule],
  controllers: [
    LoanerVehiclesController,
    LoanerBookingsController,
    LoanerDriverRecordsController,
    LoanerChargeSettingsController,
    LoanerProtocolController,
    LoanerTermsController,
  ],
  providers: [
    LoanerVehiclesService,
    LoanerVehiclesAuthorization,
    LoanerDriverRecordsService,
    LoanerChargesService,
    LoanerChargeSettingsService,
    LoanerDamageRepairService,
    LoanerProtocolService,
    LoanerTermsService,
  ],
  exports: [LoanerVehiclesService, LoanerVehiclesAuthorization],
})
export class LoanerVehiclesModule {}

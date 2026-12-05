import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';
import { PublicOnlineBookingController } from './public-online-booking.controller.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

@Module({
  imports: [PrismaModule, WorkshopModule],
  controllers: [OnlineBookingController, PublicOnlineBookingController],
  providers: [
    OnlineBookingService,
    OnlineBookingEnabledGuard,
    PublicOnlineBookingLookup,
    PublicOnlineBookingService,
  ],
})
export class OnlineBookingModule {}

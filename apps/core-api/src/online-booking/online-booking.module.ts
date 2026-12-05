import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';
import { OnlineBookingPublicController } from './online-booking-public.controller.js';
import {
  NoopOnlineBookingOtpDelivery,
  OnlineBookingOtpDelivery,
} from './online-booking-otp.js';
import { OnlineBookingRequestService } from './online-booking-request.service.js';
import { PublicOnlineBookingController } from './public-online-booking.controller.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

@Module({
  imports: [PrismaModule, WorkshopModule],
  controllers: [
    OnlineBookingController,
    PublicOnlineBookingController,
    OnlineBookingPublicController,
  ],
  providers: [
    OnlineBookingService,
    OnlineBookingEnabledGuard,
    PublicOnlineBookingLookup,
    PublicOnlineBookingService,
    OnlineBookingRequestService,
    // The mail ticket (N1-5) binds this port to the notification outbox.
    {
      provide: OnlineBookingOtpDelivery,
      useClass: NoopOnlineBookingOtpDelivery,
    },
  ],
})
export class OnlineBookingModule {}

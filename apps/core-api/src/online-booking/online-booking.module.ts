import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';
import { OnlineBookingPublicController } from './online-booking-public.controller.js';
import { OnlineBookingPublicLookup } from './online-booking-public.lookup.js';
import {
  NoopOnlineBookingOtpDelivery,
  OnlineBookingOtpDelivery,
} from './online-booking-otp.js';
import { OnlineBookingRequestService } from './online-booking-request.service.js';

@Module({
  imports: [PrismaModule, WorkshopModule],
  controllers: [OnlineBookingController, OnlineBookingPublicController],
  providers: [
    OnlineBookingService,
    OnlineBookingEnabledGuard,
    OnlineBookingPublicLookup,
    OnlineBookingRequestService,
    // The mail ticket (N1-5) binds this port to the notification outbox.
    {
      provide: OnlineBookingOtpDelivery,
      useClass: NoopOnlineBookingOtpDelivery,
    },
  ],
})
export class OnlineBookingModule {}

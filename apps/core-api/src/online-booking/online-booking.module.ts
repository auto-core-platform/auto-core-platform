import { Module } from '@nestjs/common';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import {
  NoopOnlineBookingDecisionNotifier,
  OnlineBookingDecisionNotifier,
} from './online-booking-decision-notifier.js';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';
import { OnlineBookingPublicController } from './online-booking-public.controller.js';
import {
  NoopOnlineBookingOtpDelivery,
  OnlineBookingOtpDelivery,
} from './online-booking-otp.js';
import { OnlineBookingRequestExpiryService } from './online-booking-request-expiry.service.js';
import { OnlineBookingRequestService } from './online-booking-request.service.js';
import { OnlineBookingRequestsController } from './online-booking-requests.controller.js';
import { PublicOnlineBookingController } from './public-online-booking.controller.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

@Module({
  imports: [
    PrismaModule,
    WorkshopModule,
    DomainEventStoreModule,
    DashboardRealtimeModule,
  ],
  controllers: [
    OnlineBookingController,
    OnlineBookingRequestsController,
    PublicOnlineBookingController,
    OnlineBookingPublicController,
  ],
  providers: [
    OnlineBookingService,
    OnlineBookingEnabledGuard,
    PublicOnlineBookingLookup,
    PublicOnlineBookingService,
    OnlineBookingRequestService,
    OnlineBookingDecisionService,
    OnlineBookingRequestExpiryService,
    // The mail ticket (N1-5) binds this port to the notification outbox.
    {
      provide: OnlineBookingDecisionNotifier,
      useClass: NoopOnlineBookingDecisionNotifier,
    },
    // The mail ticket (N1-5) binds this port to the notification outbox.
    {
      provide: OnlineBookingOtpDelivery,
      useClass: NoopOnlineBookingOtpDelivery,
    },
  ],
  exports: [OnlineBookingRequestExpiryService],
})
export class OnlineBookingModule {}

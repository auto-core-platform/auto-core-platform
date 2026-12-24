import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { DashboardRealtimeModule } from '../dashboard-realtime/dashboard-realtime.module.js';
import { DomainEventStoreModule } from '../domain-event-store/domain-event-store.module.js';
import { PublicRateLimitStore } from '../landing-demo-access/public-rate-limit.store.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WorkshopModule } from '../workshop/workshop.module.js';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingMailBrakes } from './online-booking-mail-brakes.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';
import { OnlineBookingPublicController } from './online-booking-public.controller.js';
import { OnlineBookingOtpDelivery } from './online-booking-otp.js';
import { OutboxOnlineBookingOtpDelivery } from './online-booking-otp-delivery.service.js';
import { OnlineBookingNotificationService } from './online-booking-notification.service.js';
import { OnlineBookingRequestExpiryService } from './online-booking-request-expiry.service.js';
import { OnlineBookingRetentionController } from './online-booking-retention.controller.js';
import { OnlineBookingRetentionService } from './online-booking-retention.service.js';
import { OnlineBookingRequestService } from './online-booking-request.service.js';
import { OnlineBookingRequestsController } from './online-booking-requests.controller.js';
import { PublicOnlineBookingController } from './public-online-booking.controller.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

@Module({
  imports: [
    PrismaModule,
    WorkshopModule,
    NotificationsModule,
    DomainEventStoreModule,
    DashboardRealtimeModule,
    AuditModule,
  ],
  controllers: [
    OnlineBookingController,
    OnlineBookingRequestsController,
    PublicOnlineBookingController,
    OnlineBookingRetentionController,
    OnlineBookingPublicController,
  ],
  providers: [
    OnlineBookingService,
    OnlineBookingEnabledGuard,
    PublicOnlineBookingLookup,
    PublicOnlineBookingService,
    OnlineBookingRequestService,
    PublicRateLimitStore,
    OnlineBookingMailBrakes,
    OnlineBookingDecisionService,
    OnlineBookingRequestExpiryService,
    OnlineBookingNotificationService,
    OnlineBookingRetentionService,
    {
      provide: OnlineBookingOtpDelivery,
      useClass: OutboxOnlineBookingOtpDelivery,
    },
  ],
  exports: [
    OnlineBookingNotificationService,
    OnlineBookingRequestExpiryService,
    OnlineBookingRetentionService,
  ],
})
export class OnlineBookingModule {}

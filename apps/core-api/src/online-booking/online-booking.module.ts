import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OnlineBookingEnabledGuard } from './online-booking-enabled.guard.js';
import { OnlineBookingController } from './online-booking.controller.js';
import { OnlineBookingService } from './online-booking.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [OnlineBookingController],
  providers: [OnlineBookingService, OnlineBookingEnabledGuard],
})
export class OnlineBookingModule {}

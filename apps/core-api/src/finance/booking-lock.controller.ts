import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { BookingLockService } from './booking-lock.service.js';
import {
  BookingLockQueryDto,
  BookingLockResponseDto,
} from './dto/booking-lock.dto.js';

@UseGuards(PermissionGuard)
@Controller('finance/booking-lock')
export class BookingLockController {
  constructor(private readonly bookingLock: BookingLockService) {}

  @Get()
  @ApiOkResponse({ type: BookingLockResponseDto })
  getBookingLock(@Query() query: BookingLockQueryDto) {
    return this.bookingLock.forBooking(query);
  }
}

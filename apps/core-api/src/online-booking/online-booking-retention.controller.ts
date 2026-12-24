import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { BookingRetentionStatusDto } from './dto/online-booking-retention.dto.js';
import { OnlineBookingRetentionService } from './online-booking-retention.service.js';

/** AUT-3782. Not behind the feature flag: requests stored earlier stay subject to retention when booking is off. */
@ApiTags('online-booking')
@UseGuards(PermissionGuard)
@Controller('online-booking/retention')
export class OnlineBookingRetentionController {
  constructor(private readonly retention: OnlineBookingRetentionService) {}

  @Get()
  @ApiOperation({ summary: 'Retention periods, approval and due requests' })
  @ApiOkResponse({ type: BookingRetentionStatusDto })
  status() {
    return this.retention.status();
  }

  @Post('approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve the deletion of due booking requests' })
  @ApiOkResponse({ type: BookingRetentionStatusDto })
  approve() {
    return this.retention.approve();
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WorkshopAppointmentMailPreviewDto } from './dto/workshop-appointment-mail-preview.dto.js';
import {
  RecordRescheduleNoticeDto,
  WorkshopRescheduleNoticeStatusDto,
} from './dto/workshop-reschedule-notice.dto.js';
import { WorkshopOrderRescheduleNoticeService } from './workshop-order-reschedule-notice.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopOrderRescheduleNoticeController {
  constructor(
    private readonly rescheduleNotice: WorkshopOrderRescheduleNoticeService,
  ) {}

  /** Contact data, both appointments and why no email can go out (AUT-4147). */
  @Get('orders/:id/reschedule-notice/status')
  @ApiOkResponse({ type: WorkshopRescheduleNoticeStatusDto })
  status(@Param('id', ResourceIdPipe) id: string) {
    return this.rescheduleNotice.status(id);
  }

  /** Subject and text of the mail "E-Mail senden" would queue now (AUT-4132). */
  @Get('orders/:id/reschedule-notice/preview')
  @ApiOkResponse({ type: WorkshopAppointmentMailPreviewDto })
  preview(@Param('id', ResourceIdPipe) id: string) {
    return this.rescheduleNotice.preview(id);
  }

  /** The advisor decides how the customer learns that the appointment moved (AUT-2078). */
  @Post('orders/:id/reschedule-notice')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The decision is recorded in the communication timeline; an email is queued for EMAIL.',
  })
  async record(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordRescheduleNoticeDto,
  ): Promise<void> {
    await this.rescheduleNotice.record(id, dto.decision);
  }
}

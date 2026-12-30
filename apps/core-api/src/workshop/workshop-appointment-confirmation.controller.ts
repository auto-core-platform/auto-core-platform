import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { WorkshopAppointmentConfirmationDto } from './dto/workshop-appointment-confirmation.dto.js';
import {
  PreviewAppointmentConfirmationDto,
  WorkshopAppointmentMailPreviewDto,
} from './dto/workshop-appointment-mail-preview.dto.js';
import { WorkshopAppointmentConfirmationPreviewService } from './workshop-appointment-confirmation-preview.service.js';
import { WorkshopAppointmentConfirmationService } from './workshop-appointment-confirmation.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopAppointmentConfirmationController {
  constructor(
    private readonly confirmation: WorkshopAppointmentConfirmationService,
    private readonly previews: WorkshopAppointmentConfirmationPreviewService,
  ) {}

  /** Subject and text of the confirmation for a visit that is being booked (AUT-4132). */
  @Post('appointment-confirmation/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopAppointmentMailPreviewDto })
  preview(@Body() dto: PreviewAppointmentConfirmationDto) {
    return this.previews.preview(dto);
  }

  /** Advisor sends the appointment confirmation of a scheduled order to the customer (AUT-2079). */
  @Post('orders/:id/appointment-confirmation')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopAppointmentConfirmationDto })
  send(@Param('id', ResourceIdPipe) id: string) {
    return this.confirmation.send(id);
  }
}

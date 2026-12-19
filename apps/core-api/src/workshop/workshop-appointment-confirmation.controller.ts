import { Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { WorkshopAppointmentConfirmationDto } from './dto/workshop-appointment-confirmation.dto.js';
import { WorkshopAppointmentConfirmationService } from './workshop-appointment-confirmation.service.js';

@ApiTags('Workshop')
@Controller('workshop')
export class WorkshopAppointmentConfirmationController {
  constructor(
    private readonly confirmation: WorkshopAppointmentConfirmationService,
  ) {}

  /** Advisor sends the appointment confirmation of a scheduled order to the customer (AUT-2079). */
  @Post('orders/:id/appointment-confirmation')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkshopAppointmentConfirmationDto })
  send(@Param('id', ResourceIdPipe) id: string) {
    return this.confirmation.send(id);
  }
}

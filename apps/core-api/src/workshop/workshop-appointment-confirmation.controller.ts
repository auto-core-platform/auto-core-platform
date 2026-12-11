import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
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
  send(@Param('id', ParseUUIDPipe) id: string) {
    return this.confirmation.send(id);
  }
}

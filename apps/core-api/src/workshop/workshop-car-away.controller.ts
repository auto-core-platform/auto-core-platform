import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CarArrivalDto,
  CarAwayStateDto,
  CarAwayUndoDto,
  TakeCarAwayDto,
} from './dto/workshop-car-away.dto.js';
import { WorkshopCarAwayService } from './workshop-car-away.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopCarAwayController {
  constructor(private readonly carAway: WorkshopCarAwayService) {}

  /** Visits of an order and whether the customer has the car (AUT-4621). */
  @Get('orders/:id/car-away')
  @ApiOkResponse({ type: CarAwayStateDto })
  getState(@Param('id', ResourceIdPipe) id: string) {
    return this.carAway.getState(id);
  }

  /** The customer takes the car along; bay and mechanic are free from now. */
  @Post('orders/:id/car-away')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CarAwayStateDto })
  takeAway(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: TakeCarAwayDto,
  ) {
    return this.carAway.takeAway(id, dto);
  }

  /** Short check-in when the car comes back. */
  @Post('orders/:id/car-away/arrival')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CarAwayStateDto })
  recordArrival(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: CarArrivalDto,
  ) {
    return this.carAway.recordArrival(id, dto);
  }

  /** Undo until the next visit starts. */
  @Delete('orders/:id/car-away')
  @ApiOkResponse({ type: CarAwayUndoDto })
  undo(@Param('id', ResourceIdPipe) id: string) {
    return this.carAway.undo(id);
  }
}

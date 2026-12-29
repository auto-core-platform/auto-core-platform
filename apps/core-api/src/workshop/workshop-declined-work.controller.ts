import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WorkshopDeclinedWorkDto } from './dto/workshop-declined-work.dto.js';
import { WorkshopDeclinedWorkService } from './workshop-declined-work.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop')
export class WorkshopDeclinedWorkController {
  constructor(private readonly declinedWork: WorkshopDeclinedWorkService) {}

  /** Recommended work the customer declined, of this vehicle at the active site. */
  @Get('vehicles/:vehicleId/declined-work')
  @ApiOkResponse({ type: WorkshopDeclinedWorkDto, isArray: true })
  list(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.declinedWork.listForVehicle(vehicleId);
  }
}

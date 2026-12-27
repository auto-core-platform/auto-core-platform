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
import {
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  DecommissionVehicleDto,
  VehicleDeletionCheckDto,
  VehicleLifecycleStateDto,
} from './vehicle-lifecycle.dto.js';
import { VehicleLifecycleService } from './vehicle-lifecycle.service.js';

@Controller('vehicles/:id')
@UseGuards(PermissionGuard)
export class VehicleLifecycleController {
  constructor(private readonly lifecycle: VehicleLifecycleService) {}

  @Post('decommission')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retire a customer vehicle with a reason' })
  @ApiOkResponse({ type: VehicleLifecycleStateDto })
  @ApiConflictResponse({ description: 'Already decommissioned' })
  @ApiUnprocessableEntityResponse({ description: 'Dealer stock vehicle' })
  decommission(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: DecommissionVehicleDto,
  ) {
    return this.lifecycle.decommission(id, dto.reason);
  }

  @Post('reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bring a retired vehicle back' })
  @ApiOkResponse({ type: VehicleLifecycleStateDto })
  @ApiConflictResponse({ description: 'Not decommissioned' })
  reactivate(@Param('id', ResourceIdPipe) id: string) {
    return this.lifecycle.reactivate(id);
  }

  @Get('deletion-check')
  @ApiOperation({ summary: 'What blocks deleting the vehicle' })
  @ApiOkResponse({ type: VehicleDeletionCheckDto })
  deletionCheck(@Param('id', ResourceIdPipe) id: string) {
    return this.lifecycle.deletionCheck(id);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a vehicle without documents' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'Something hangs on the vehicle' })
  remove(@Param('id', ResourceIdPipe) id: string) {
    return this.lifecycle.remove(id);
  }
}

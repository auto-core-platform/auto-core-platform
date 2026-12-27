import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  RecordVehicleMileageDto,
  VehicleMileageResponseDto,
} from './dto/vehicle-mileage.dto.js';
import { VehicleMileageService } from './vehicle-mileage.service.js';

@Controller('vehicles/:id/mileage')
@UseGuards(PermissionGuard)
export class VehicleMileageController {
  constructor(private readonly mileage: VehicleMileageService) {}

  @Get()
  @ApiOperation({ summary: 'Current odometer reading and earlier readings' })
  @ApiOkResponse({ type: VehicleMileageResponseDto })
  read(@Param('id', ResourceIdPipe) id: string) {
    return this.mileage.read(id);
  }

  @Post()
  @ApiOperation({ summary: 'Record an odometer reading on the vehicle' })
  @ApiCreatedResponse({ type: VehicleMileageResponseDto })
  record(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: RecordVehicleMileageDto,
  ) {
    return this.mileage.record(id, dto);
  }
}

import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CreateVehicleTestDriveDto,
  VehicleTestDriveDriverRecordListDto,
  VehicleTestDriveDto,
  VehicleTestDriveListDto,
  VehicleTestDriveProtocolDto,
} from './vehicle-test-drive.dto.js';
import { VehicleTestDriveService } from './vehicle-test-drive.service.js';

@ApiTags('vehicle-stock')
@UseGuards(PermissionGuard)
@Controller('vehicle-stock')
export class VehicleTestDriveController {
  constructor(private readonly testDrives: VehicleTestDriveService) {}

  @Get('test-drives/:id')
  @ApiOperation({ summary: 'Data of one test drive protocol' })
  @ApiOkResponse({ type: VehicleTestDriveProtocolDto })
  protocol(@Param('id', ResourceIdPipe) id: string) {
    return this.testDrives.protocol(id);
  }

  @Get(':vehicleId/test-drives')
  @ApiOperation({ summary: 'Test drives of a stock vehicle' })
  @ApiOkResponse({ type: VehicleTestDriveListDto })
  list(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.testDrives.list(vehicleId);
  }

  @Get(':vehicleId/test-drives/driver-records')
  @ApiOperation({ summary: 'Retained drivers of erased customers' })
  @ApiOkResponse({ type: VehicleTestDriveDriverRecordListDto })
  driverRecords(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.testDrives.driverRecords(vehicleId);
  }

  @Post(':vehicleId/test-drives')
  @ApiOperation({ summary: 'Record a test drive' })
  @ApiCreatedResponse({ type: VehicleTestDriveDto })
  create(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: CreateVehicleTestDriveDto,
  ) {
    return this.testDrives.create(vehicleId, dto);
  }
}

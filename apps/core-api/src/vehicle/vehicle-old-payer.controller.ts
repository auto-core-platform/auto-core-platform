import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  EndVehicleOldPayersDto,
  EndVehicleOldPayersResponseDto,
  VehicleOldPayersResponseDto,
} from './dto/vehicle-old-payer.dto.js';
import { VehicleOldPayerService } from './vehicle-old-payer.service.js';

@Controller('vehicle-old-payers')
@UseGuards(PermissionGuard)
export class VehicleOldPayerController {
  constructor(private readonly oldPayers: VehicleOldPayerService) {}

  @Get()
  @ApiOperation({
    summary: 'List cars whose payer started before the present owner',
  })
  @ApiOkResponse({ type: VehicleOldPayersResponseDto })
  list() {
    return this.oldPayers.list();
  }

  @Post('end')
  @ApiOperation({
    summary: 'End the chosen old payers on the day the present owner started',
  })
  @ApiCreatedResponse({ type: EndVehicleOldPayersResponseDto })
  end(@Body() dto: EndVehicleOldPayersDto) {
    return this.oldPayers.end(dto.party_ids);
  }
}

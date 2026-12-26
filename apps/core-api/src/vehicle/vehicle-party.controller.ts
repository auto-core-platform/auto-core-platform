import {
  UseGuards,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  CreateVehiclePartyDto,
  EndVehiclePartyDto,
  SetVehiclePayerDto,
  VehiclePartiesResponseDto,
  VehiclePartyResponseDto,
} from './dto/vehicle-party.dto.js';
import { VehiclePartyService } from './vehicle-party.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';

@Controller('vehicles/:vehicleId/parties')
@UseGuards(PermissionGuard)
export class VehiclePartyController {
  constructor(private readonly parties: VehiclePartyService) {}

  @Get()
  @ApiOperation({
    summary: 'List vehicle parties with history and the payer suggestion',
  })
  @ApiOkResponse({ type: VehiclePartiesResponseDto })
  @ApiNotFoundResponse({ description: 'Vehicle was not found' })
  list(@Param('vehicleId', ResourceIdPipe) vehicleId: string) {
    return this.parties.list(vehicleId);
  }

  @Post()
  @ApiOperation({ summary: 'Add a vehicle party' })
  @ApiCreatedResponse({ type: VehiclePartyResponseDto })
  @ApiConflictResponse({ description: 'Overlaps an existing party interval' })
  @ApiUnprocessableEntityResponse({ description: 'Invalid interval or role' })
  add(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: CreateVehiclePartyDto,
  ) {
    return this.parties.add(vehicleId, dto);
  }

  @Put('payer')
  @ApiOperation({
    summary: 'Set the payer of the vehicle for all future orders',
  })
  @ApiOkResponse({ type: VehiclePartyResponseDto })
  setPayer(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: SetVehiclePayerDto,
  ) {
    return this.parties.setPayer(vehicleId, dto);
  }

  @Patch(':partyId')
  @ApiOperation({ summary: 'End an open-ended vehicle party' })
  @ApiOkResponse({ type: VehiclePartyResponseDto })
  @ApiConflictResponse({ description: 'The party already has an end date' })
  @ApiUnprocessableEntityResponse({ description: 'Invalid end date' })
  end(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('partyId', ResourceIdPipe) partyId: string,
    @Body() dto: EndVehiclePartyDto,
  ) {
    return this.parties.end(vehicleId, partyId, dto);
  }
}

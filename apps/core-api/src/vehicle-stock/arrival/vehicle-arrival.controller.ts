import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { VehicleArrivalService } from './vehicle-arrival.service.js';
import { VehicleTransportClaimService } from './vehicle-transport-claim.service.js';
import {
  CreateArrivalCheckDto,
  LinkArrivalRepairOrderDto,
  RecordClaimRefundDto,
  TransportClaimListQueryDto,
  UpdateTransportClaimDto,
} from './dto/vehicle-arrival.dto.js';

@ApiTags('vehicle-arrival-checks')
@UseGuards(PermissionGuard)
@Controller('vehicle-arrival-checks')
export class VehicleArrivalController {
  constructor(
    private readonly checks: VehicleArrivalService,
    private readonly claims: VehicleTransportClaimService,
  ) {}

  @Get('candidates')
  candidates(@Query('search') search?: string) {
    return this.checks.candidates(search);
  }

  @Get('claims')
  listClaims(@Query() query: TransportClaimListQueryDto) {
    return this.claims.list(query.status, query.page);
  }

  @Get('damages/:damageId/photo')
  damagePhoto(@Param('damageId') damageId: string) {
    return this.claims.photo(damageId);
  }

  @Get('vehicle/:vehicleId')
  forVehicle(@Param('vehicleId') vehicleId: string) {
    return this.checks.forVehicle(vehicleId);
  }

  @Post()
  create(@Body() dto: CreateArrivalCheckDto) {
    return this.checks.create(dto);
  }

  @Post(':id/clear')
  clear(@Param('id') id: string) {
    return this.checks.clear(id);
  }

  @Post(':id/repair-order')
  linkRepairOrder(
    @Param('id') id: string,
    @Body() dto: LinkArrivalRepairOrderDto,
  ) {
    return this.checks.linkRepairOrder(id, dto.workshop_order_id);
  }

  @Patch('claims/:claimId')
  updateClaim(
    @Param('claimId') claimId: string,
    @Body() dto: UpdateTransportClaimDto,
  ) {
    return this.claims.update(claimId, dto);
  }

  @Post('claims/:claimId/refund')
  recordRefund(
    @Param('claimId') claimId: string,
    @Body() dto: RecordClaimRefundDto,
  ) {
    return this.claims.recordRefund(claimId, dto);
  }
}

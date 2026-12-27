import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import type { Response } from 'express';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { VehicleListingService } from './vehicle-listing.service.js';
import {
  CreateVehicleListingDto,
  PatchVehicleListingChannelDto,
  PatchVehicleListingDto,
  VehicleListingDto,
} from './dto/vehicle-listing.dto.js';
import {
  VehicleListingPriceCheckDto,
  VehicleListingPriceCheckQueryDto,
  VehicleListingPriceHistoryDto,
} from './dto/vehicle-listing-price.dto.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';

@ApiTags('vehicle-stock')
@UseGuards(PermissionGuard)
@Controller('vehicle-stock/:vehicleId/listing')
export class VehicleListingController {
  constructor(private readonly listings: VehicleListingService) {}

  @Get('price-history')
  @ApiOperation({ summary: 'Price changes of the current listing' })
  @ApiOkResponse({ type: VehicleListingPriceHistoryDto })
  getPriceHistory(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
  ): Promise<VehicleListingPriceHistoryDto> {
    return this.listings.getPriceHistory(vehicleId);
  }

  @Get('price-check')
  @ApiOperation({ summary: 'Reasons to confirm a new asking price' })
  @ApiOkResponse({ type: VehicleListingPriceCheckDto })
  checkPrice(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Query() query: VehicleListingPriceCheckQueryDto,
  ): Promise<VehicleListingPriceCheckDto> {
    return this.listings.checkPrice(vehicleId, query.price_gross_eur);
  }

  @Get()
  @ApiOperation({
    summary: 'Get marketplace listing for the current stock cycle',
  })
  @ApiOkResponse({
    type: VehicleListingDto,
    nullable: true,
    description:
      'The listing, or JSON null when the vehicle has no listing in the current stock cycle. 404 only for unknown vehicles.',
  })
  async get(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VehicleListingDto | null> {
    const listing = await this.listings.getListing(vehicleId);
    if (listing === null) {
      // NestJS sends an empty body for null returns; serialize JSON null explicitly.
      res.status(HttpStatus.OK).json(null);
    }
    return listing;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create marketplace listing for the current stock cycle',
  })
  @ApiCreatedResponse({ type: VehicleListingDto })
  create(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: CreateVehicleListingDto,
  ) {
    return this.listings.createListing(vehicleId, dto);
  }

  @Patch()
  @ApiOperation({ summary: 'Update marketplace listing content' })
  @ApiOkResponse({ type: VehicleListingDto })
  patch(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: PatchVehicleListingDto,
  ) {
    return this.listings.patchListing(vehicleId, dto);
  }

  @Patch('channels/:platform')
  @ApiOperation({ summary: 'Update per-portal listing channel desired state' })
  @ApiOkResponse({ type: VehicleListingDto })
  patchChannel(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('platform') platform: string,
    @Body() dto: PatchVehicleListingChannelDto,
  ) {
    return this.listings.patchChannel(vehicleId, platform, dto);
  }
}

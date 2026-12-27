import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { VehiclePurchaseService } from './vehicle-purchase.service.js';
import { VehiclePurchaseReversalService } from './vehicle-purchase-reversal.service.js';
import { ReverseVehiclePurchaseDto } from './dto/reverse-vehicle-purchase.dto.js';
import { VehiclePurchaseReversalStatusDto } from './dto/vehicle-purchase-reversal-status.dto.js';
import { CreateVehiclePurchaseDto } from './dto/create-vehicle-purchase.dto.js';
import { ReceiveVehiclePurchaseDto } from './dto/receive-vehicle-purchase.dto.js';
import { PatchVehiclePurchaseDto } from './dto/patch-vehicle-purchase.dto.js';
import { VehiclePurchaseTaxService } from './vehicle-purchase-tax.service.js';
import { ConfirmVehiclePurchaseTaxDto } from './dto/confirm-vehicle-purchase-tax.dto.js';
import { AddVehiclePurchasePriceDto } from './dto/add-vehicle-purchase-price.dto.js';
import { VehiclePurchaseOpeningService } from './vehicle-purchase-opening.service.js';

@ApiTags('vehicle-purchases')
@UseGuards(PermissionGuard)
@Controller('vehicle-purchases')
export class VehiclePurchaseController {
  constructor(
    private readonly purchases: VehiclePurchaseService,
    private readonly reversals: VehiclePurchaseReversalService,
    private readonly tax: VehiclePurchaseTaxService,
    private readonly opening: VehiclePurchaseOpeningService,
  ) {}

  @Post()
  create(@Body() dto: CreateVehiclePurchaseDto) {
    return this.purchases.create(dto);
  }

  @Get('vin-check')
  checkVin(@Query('vin') vin?: string) {
    return this.purchases.checkVin(vin ?? '');
  }

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.purchases.findAll(
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : pageSize ? parseInt(pageSize, 10) : 25,
      search,
    );
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    const purchase = await this.purchases.findOne(id);
    return purchase.acquisition_kind === 'OPENING_BALANCE'
      ? { ...purchase, opening_import: await this.opening.findImport(id) }
      : purchase;
  }

  @Post(':id/opening-price')
  addOpeningPrice(
    @Param('id') id: string,
    @Body() dto: AddVehiclePurchasePriceDto,
  ) {
    return this.opening.addPrice(id, dto.purchase_price);
  }

  @Patch(':id')
  updateDraft(@Param('id') id: string, @Body() dto: PatchVehiclePurchaseDto) {
    return this.purchases.updateDraft(id, dto);
  }

  @Post(':id/tax-basis')
  confirmTaxBasis(
    @Param('id') id: string,
    @Body() dto: ConfirmVehiclePurchaseTaxDto,
  ) {
    return this.tax.confirm(id, dto);
  }

  @Post(':id/receive')
  receive(
    @Param('id') id: string,
    @Body() dto: ReceiveVehiclePurchaseDto = {},
  ) {
    return this.purchases.receive(
      id,
      dto.confirm_stock_data_overwrite,
      dto.keep_party_ids,
    );
  }

  @Get(':id/reversal')
  @ApiOkResponse({ type: VehiclePurchaseReversalStatusDto })
  getReversalStatus(@Param('id') id: string) {
    return this.reversals.getStatus(id);
  }

  @Post(':id/reverse')
  @ApiOkResponse({ type: VehiclePurchaseReversalStatusDto })
  reverse(@Param('id') id: string, @Body() dto: ReverseVehiclePurchaseDto) {
    return this.reversals.reverse(id, dto.reason);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.purchases.cancel(id);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.purchases.remove(id);
  }
}

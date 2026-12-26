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
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CancelVehicleOrderDto,
  ChangeVehicleOrderDateDto,
  CreateVehicleOrderDto,
  UpdateVehicleOrderDto,
  VehicleOrderDetailDto,
  VehicleOrderListDto,
  VehicleOrderListQueryDto,
} from './vehicle-order.dto.js';
import { VehicleOrderService } from './vehicle-order.service.js';

@ApiTags('vehicle-orders')
@UseGuards(PermissionGuard)
@Controller('vehicle-orders')
export class VehicleOrderController {
  constructor(private readonly orders: VehicleOrderService) {}

  @Get()
  @ApiOkResponse({ type: VehicleOrderListDto })
  findAll(@Query() query: VehicleOrderListQueryDto) {
    return this.orders.findAll(query);
  }

  @Get(':id')
  @ApiOkResponse({ type: VehicleOrderDetailDto })
  findOne(@Param('id') id: string) {
    return this.orders.findOne(id);
  }

  @Post()
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  create(@Body() dto: CreateVehicleOrderDto) {
    return this.orders.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ type: VehicleOrderDetailDto })
  update(@Param('id') id: string, @Body() dto: UpdateVehicleOrderDto) {
    return this.orders.update(id, dto);
  }

  @Post(':id/order')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  markOrdered(@Param('id') id: string) {
    return this.orders.markOrdered(id);
  }

  @Post(':id/dates')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  changeDate(@Param('id') id: string, @Body() dto: ChangeVehicleOrderDateDto) {
    return this.orders.changeDate(id, dto);
  }

  @Post(':id/cancel')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  cancel(@Param('id') id: string, @Body() dto: CancelVehicleOrderDto) {
    return this.orders.cancel(id, dto.reason);
  }

  @Post(':id/copy')
  @ApiCreatedResponse({ type: VehicleOrderDetailDto })
  copy(@Param('id') id: string) {
    return this.orders.copy(id);
  }
}

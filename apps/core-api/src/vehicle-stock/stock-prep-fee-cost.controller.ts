import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { StockPrepFeeCostService } from './stock-prep-fee-cost.service.js';
import {
  SaveStockPrepFeeCostsDto,
  StockPrepFeeCostListDto,
} from './dto/stock-prep-fee-cost.dto.js';

@ApiTags('Workshop')
@Controller('workshop/orders/:orderId/fee-costs')
@UseGuards(PermissionGuard)
export class StockPrepFeeCostController {
  constructor(private readonly feeCosts: StockPrepFeeCostService) {}

  @Get()
  @ApiOperation({ summary: 'Fee lines of a preparation order without a cost' })
  @ApiOkResponse({ type: StockPrepFeeCostListDto })
  list(@Param('orderId') orderId: string) {
    return this.feeCosts.list(orderId);
  }

  @Put()
  @ApiOperation({ summary: 'Enter the cost of preparation fee lines' })
  @ApiOkResponse({ type: StockPrepFeeCostListDto })
  save(
    @Param('orderId') orderId: string,
    @Body() dto: SaveStockPrepFeeCostsDto,
  ) {
    return this.feeCosts.save(orderId, dto);
  }
}

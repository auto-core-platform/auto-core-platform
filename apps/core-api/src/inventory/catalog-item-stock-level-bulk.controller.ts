import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CatalogItemStockLevelBulkService } from './catalog-item-stock-level-bulk.service.js';
import {
  BulkStockLevelDto,
  BulkStockLevelResponseDto,
} from './dto/bulk-stock-level.dto.js';

@Controller('inventory')
@UseGuards(PermissionGuard)
export class CatalogItemStockLevelBulkController {
  constructor(private readonly stockLevels: CatalogItemStockLevelBulkService) {}

  @Post('stock-levels/bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set or remove minimum stock and refill quantity of many parts',
  })
  @ApiOkResponse({ type: BulkStockLevelResponseDto })
  async bulkUpdate(@Body() dto: BulkStockLevelDto) {
    return await this.stockLevels.bulkUpdate(dto);
  }
}

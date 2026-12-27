import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  InventoryValueQueryDto,
  InventoryValueReportDto,
} from './dto/inventory-value.dto.js';
import { InventoryValueService } from './inventory-value.service.js';

@ApiTags('inventory')
@UseGuards(PermissionGuard)
@Controller('inventory-value')
export class InventoryValueController {
  constructor(private readonly inventoryValue: InventoryValueService) {}

  @Get()
  @ApiOkResponse({ type: InventoryValueReportDto })
  report(@Query() query: InventoryValueQueryDto) {
    return this.inventoryValue.report(query);
  }
}

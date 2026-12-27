import { Controller, Get, Inject, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PartSupplyDto } from './dto/part-supply.dto.js';
import { PartSupplyService } from './part-supply.service.js';

@ApiTags('part-supply')
@Controller()
@UseGuards(PermissionGuard)
export class PartSupplyController {
  constructor(
    @Inject(PartSupplyService) private readonly supply: PartSupplyService,
  ) {}

  @Get('workshop/orders/:id/part-supply')
  @ApiOkResponse({ type: PartSupplyDto })
  workshopOrder(@Param('id') id: string) {
    return this.supply.forWorkshopOrder(id);
  }

  @Get('sales-orders/:id/part-supply')
  @ApiOkResponse({ type: PartSupplyDto })
  salesOrder(@Param('id', ResourceIdPipe) id: string) {
    return this.supply.forSalesOrder(id);
  }
}

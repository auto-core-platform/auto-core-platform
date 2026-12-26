import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { ReplenishmentLineDto } from './dto/replenishment-response.dto.js';
import { ReplenishmentService } from './replenishment.service.js';

@Controller('parts-replenishment')
@UseGuards(PermissionGuard)
export class PurchaseReplenishmentController {
  constructor(private readonly replenishment: ReplenishmentService) {}

  @Get()
  @ApiOperation({
    summary:
      'Stock articles below their minimum at the active site, with quantity and vendor hints',
  })
  @ApiOkResponse({ type: [ReplenishmentLineDto] })
  async findProposals(): Promise<ReplenishmentLineDto[]> {
    return await this.replenishment.findProposals();
  }
}

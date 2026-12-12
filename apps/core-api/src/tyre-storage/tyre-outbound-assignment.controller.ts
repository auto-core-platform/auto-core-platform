import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  TyreOutboundAssignDto,
  TyreOutboundAssignmentStateDto,
  TyreOutboundListQueryDto,
  TyreOutboundPickableListDto,
} from './dto/tyre-outbound-assignment.dto.js';
import { TyreOutboundAssignmentService } from './tyre-outbound-assignment.service.js';

@ApiTags('tyre-sets')
@UseGuards(PermissionGuard)
@Controller('tyre-outbound-assignments')
export class TyreOutboundAssignmentController {
  constructor(private readonly service: TyreOutboundAssignmentService) {}

  @Get()
  @ApiOperation({
    summary:
      'Pickable outgoing sets of an appointment day (picking list source)',
  })
  @ApiOkResponse({ type: TyreOutboundPickableListDto })
  listPickable(@Query() query: TyreOutboundListQueryDto) {
    return this.service.listPickable(query.date);
  }

  @Get('orders/:orderId')
  @ApiOperation({ summary: 'Outgoing set assignment of a workshop order' })
  @ApiOkResponse({ type: TyreOutboundAssignmentStateDto })
  getForOrder(@Param('orderId') orderId: string) {
    return this.service.getForOrder(orderId);
  }

  @Put('orders/:orderId')
  @ApiOperation({ summary: 'Assign the outgoing stored set to a booked order' })
  @ApiOkResponse({ type: TyreOutboundAssignmentStateDto })
  assign(
    @Param('orderId') orderId: string,
    @Body() dto: TyreOutboundAssignDto,
  ) {
    return this.service.assign(orderId, dto.tyreSetId);
  }

  @Delete('orders/:orderId')
  @ApiOperation({ summary: 'Remove the outgoing set assignment of an order' })
  @ApiOkResponse({ type: TyreOutboundAssignmentStateDto })
  release(@Param('orderId') orderId: string) {
    return this.service.release(orderId);
  }
}

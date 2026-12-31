import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PurchasePriceInterceptor } from '../../permissions/purchase-price-visibility.js';
import { CounterCancellationService } from './counter-cancellation.service.js';
import { CounterPartsService } from './counter-parts.service.js';
import { CounterPickupService } from './counter-pickup.service.js';
import {
  CounterDemandLineDto,
  CounterOrderStatusDto,
  CounterPickupDto,
  CounterSupplierOrderResultDto,
  CreateCounterSupplierOrderDto,
  DecideCounterCancellationDto,
} from './dto/counter-parts.dto.js';

@ApiTags('counter-parts')
@Controller('counter-parts')
@UseGuards(PermissionGuard)
export class CounterPartsController {
  constructor(
    private readonly parts: CounterPartsService,
    private readonly pickup: CounterPickupService,
    private readonly cancellation: CounterCancellationService,
  ) {}

  @Get('demand')
  @UseInterceptors(PurchasePriceInterceptor)
  @ApiQuery({
    name: 'salesOrderId',
    required: false,
    schema: { type: 'string' },
  })
  @ApiOkResponse({ type: [CounterDemandLineDto] })
  demand(@Query('salesOrderId') salesOrderId?: string) {
    return this.parts.demand(salesOrderId);
  }

  @Post('supplier-orders')
  @ApiCreatedResponse({ type: CounterSupplierOrderResultDto })
  order(@Body() dto: CreateCounterSupplierOrderDto) {
    return this.parts.order(dto);
  }

  @Get('pickups')
  @ApiOkResponse({ type: [CounterPickupDto] })
  pickups() {
    return this.pickup.pickups();
  }

  @Get('orders/:id')
  @ApiOkResponse({ type: CounterOrderStatusDto })
  status(@Param('id', ResourceIdPipe) id: string) {
    return this.pickup.status(id);
  }

  @Post('orders/:id/pickup-email')
  @HttpCode(200)
  @ApiOkResponse({ type: CounterOrderStatusDto })
  sendPickupEmail(@Param('id', ResourceIdPipe) id: string) {
    return this.pickup.sendEmail(id);
  }

  @Post('cancellations/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  decide(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: DecideCounterCancellationDto,
  ): Promise<void> {
    return this.cancellation.decide(id, dto.decision);
  }
}

import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  CreateInvoiceDeliveryDto,
  InvoiceDeliveriesDto,
  InvoiceDeliveryDto,
} from './invoice-delivery.dto.js';
import { InvoiceDeliveryService } from './invoice-delivery.service.js';

@ApiTags('invoices')
@Controller('invoices/:id/deliveries')
@UseGuards(PermissionGuard)
export class InvoiceDeliveryController {
  constructor(private readonly deliveries: InvoiceDeliveryService) {}

  @Get()
  @ApiOkResponse({ type: InvoiceDeliveriesDto })
  list(@Param('id', ResourceIdPipe) id: string) {
    return this.deliveries.list(id);
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: InvoiceDeliveryDto })
  create(
    @Param('id', ResourceIdPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateInvoiceDeliveryDto,
  ) {
    return this.deliveries.create(id, key, dto);
  }
}

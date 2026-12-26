import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { DownPaymentsService } from './down-payments.service.js';
import {
  CreateDownPaymentDto,
  DownPaymentDto,
  DownPaymentListDto,
  DownPaymentSourceDto,
} from './dto/down-payment.dto.js';

/** AUT-3338: down payment invoices of a sales order, workshop order or vehicle sale. */
@Controller('down-payments')
@UseGuards(PermissionGuard)
export class DownPaymentsController {
  constructor(private readonly downPayments: DownPaymentsService) {}

  @Get()
  @ApiOkResponse({ type: DownPaymentListDto })
  list(@Query() query: DownPaymentSourceDto) {
    return this.downPayments.list(query);
  }

  @Post()
  @DryRunRefused()
  @ApiCreatedResponse({ type: DownPaymentDto })
  create(@Body() dto: CreateDownPaymentDto) {
    return this.downPayments.create(dto);
  }
}

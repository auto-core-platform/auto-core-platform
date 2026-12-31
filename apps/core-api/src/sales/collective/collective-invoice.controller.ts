import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { CollectiveInvoiceOverviewService } from './collective-invoice-overview.service.js';
import { CollectiveInvoiceService } from './collective-invoice.service.js';
import {
  CollectiveInvoiceOverviewDto,
  CollectiveInvoiceOverviewQueryDto,
} from './dto/collective-invoice-overview.dto.js';
import { CollectiveInvoicePreviewDto } from './dto/collective-invoice-preview.dto.js';
import {
  CollectiveInvoicePreviewQueryDto,
  IssueCollectiveInvoiceDto,
} from './dto/issue-collective-invoice.dto.js';
import { IssuedCollectiveInvoiceDto } from './dto/issued-collective-invoice.dto.js';

@Controller('sales/collective-invoices')
@UseGuards(PermissionGuard)
export class CollectiveInvoiceController {
  constructor(
    private readonly invoices: CollectiveInvoiceService,
    private readonly overviews: CollectiveInvoiceOverviewService,
  ) {}

  @Get('overview')
  @ApiOperation({
    summary:
      'Every collective invoice one company could issue for a month, for the authorized sites of the user, with every reason that stops it (AUT-4540)',
  })
  @ApiOkResponse({ type: CollectiveInvoiceOverviewDto })
  overview(
    @Query() query: CollectiveInvoiceOverviewQueryDto,
  ): Promise<CollectiveInvoiceOverviewDto> {
    return this.overviews.overview(query);
  }

  @Get('preview')
  @ApiOperation({
    summary:
      'Show what the open counter deliveries of one recipient, site and month would bill, with every reason that stops the invoice (AUT-4537)',
  })
  @ApiOkResponse({ type: CollectiveInvoicePreviewDto })
  preview(
    @Query() query: CollectiveInvoicePreviewQueryDto,
  ): Promise<CollectiveInvoicePreviewDto> {
    return this.invoices.preview(query);
  }

  @Post()
  @ApiOperation({
    summary:
      'Issue one collective invoice exactly as the preview showed it; books no stock (AUT-4537)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'The same key returns the same invoice.',
  })
  @ApiCreatedResponse({ type: IssuedCollectiveInvoiceDto })
  issue(
    @Body() dto: IssueCollectiveInvoiceDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<IssuedCollectiveInvoiceDto> {
    return this.invoices.issue(dto, idempotencyKey);
  }
}

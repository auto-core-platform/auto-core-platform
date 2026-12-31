import {
  Controller,
  Get,
  Headers,
  Post,
  Body,
  Param,
  Put,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  getSchemaPath,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { FinalizeInvoiceDto } from './dto/finalize-invoice.dto.js';
import { SalesService } from './sales.service.js';
import { CreateInvoiceDto } from './dto/create-invoice.dto.js';
import {
  InvoiceCursorPageResponseDto,
  InvoiceListEntryResponseDto,
  InvoiceResponseDto,
} from './dto/invoice-response.dto.js';
import { InvoiceAggregateResponseDto } from './dto/invoice-aggregate-response.dto.js';
import { parseSortDirection } from '../inventory/inventory-list-query.js';
import { InvoiceListService } from './invoice-list.service.js';
import { parseListPage } from '../common/list-cursor/index.js';
import { resolveInvoiceCursorLimit } from './invoice-list-cursor.js';
import { InvoiceBacklogService } from './invoice-backlog.service.js';
import {
  BillableOrdersResponseDto,
  UnbilledDeliveriesResponseDto,
} from './dto/billable-orders-response.dto.js';
import { UnbilledDeliveriesQueryDto } from './dto/unbilled-deliveries-query.dto.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import { ApiListCursorModeQuery } from '../common/dto/list-cursor-query.decorator.js';
import { DryRunRefused } from '../dry-run/dry-run.decorators.js';
import { UpdateInvoiceDraftDto } from './dto/update-invoice-draft.dto.js';

const INVOICE_STATUS_QUERY = {
  name: 'status',
  required: false,
  description:
    'Comma-separated invoice statuses (DRAFT, FINALIZED, ISSUED, PAID, CANCELLED) and/or the derived `OPEN` (issued or finalized with a remaining balance), `OVERDUE` (open and due date passed) and `UNSENT` (issued, neither e-mailed nor handed over). Unknown values return 400 LIST_STATUS_INVALID. Cursor mode only.',
  schema: { type: 'string' },
} as const;

@Controller('sales')
@UseGuards(PermissionGuard)
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly invoiceList: InvoiceListService,
    private readonly invoiceBacklog: InvoiceBacklogService,
  ) {}

  @Post('invoices')
  @ApiCreatedResponse({ type: InvoiceResponseDto })
  createDraft(@Body() createInvoiceDto: CreateInvoiceDto) {
    return this.salesService.createDraft(createInvoiceDto);
  }

  @Patch('invoices/:id')
  @ApiOkResponse({
    schema: { type: 'object' },
  })
  updateDraft(
    @Param('id') id: string,
    @Body() updateInvoiceDto: UpdateInvoiceDraftDto,
  ) {
    return this.salesService.updateDraft(id, updateInvoiceDto);
  }

  @Put('invoices/:id/finalize')
  @DryRunRefused(
    'Invoice finalization consumes numbering sequences and creates irreversible legal tax records',
  )
  @ApiOkResponse({ type: InvoiceResponseDto })
  finalize(@Param('id') id: string, @Body() body?: FinalizeInvoiceDto) {
    return this.salesService.finalize(id, body);
  }

  @Get('invoices/billable-orders')
  @ApiOperation({
    summary:
      'Completed sales and workshop orders without an invoice (tenant and site scoped)',
  })
  @ApiOkResponse({ type: BillableOrdersResponseDto })
  billableOrders() {
    return this.invoiceBacklog.findBillableOrders();
  }

  @Get('invoices/unbilled-deliveries')
  @ApiOperation({
    summary:
      'Handed over orders that wait for the collective invoice, of all authorized sites, by recipient, site and month (AUT-4540)',
  })
  @ApiOkResponse({ type: UnbilledDeliveriesResponseDto })
  unbilledDeliveries(@Query() query: UnbilledDeliveriesQueryDto) {
    return this.invoiceBacklog.findUnbilledDeliveries(query.page);
  }

  @Get('invoices/capped-count')
  @ApiOperation({
    summary: 'Bounded match count for the invoice list search (ADR-0035)',
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery(INVOICE_STATUS_QUERY)
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.invoiceList.cappedListCount({ search, status }, scopeContext);
  }

  @Get('invoices/aggregate')
  @ApiOperation({
    summary:
      'Count, sums and status groups over every match of the invoice list filter (tenant and site scoped)',
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery(INVOICE_STATUS_QUERY)
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: InvoiceAggregateResponseDto })
  aggregate(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    return this.invoiceList.aggregate({ search, status }, scopeContext);
  }

  @Get('invoices')
  @ApiOperation({
    summary:
      'List invoices. An array of at most `limit` rows (default 25, maximum 100, `page` from 1), never unbounded; `pagination=cursor` returns a keyset page.',
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiListCursorModeQuery()
  @ApiQuery({
    name: 'limit',
    required: false,
    description:
      'Default 50, maximum 100 (larger values are capped); anything else is 400 `INVALID_PAGINATION`.',
    schema: { type: 'integer', minimum: 1, maximum: 100 },
  })
  @ApiQuery({
    name: 'page',
    required: false,
    description: 'Offset mode only: page from 1 (default 1).',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({ name: 'search', required: false, schema: { type: 'string' } })
  @ApiQuery(INVOICE_STATUS_QUERY)
  @ApiQuery({
    name: 'sortField',
    required: false,
    description: 'Cursor mode only: `invoice_number` or `date` (default).',
    schema: { type: 'string', enum: ['invoice_number', 'date'] },
  })
  @ApiQuery({
    name: 'sortDirection',
    required: false,
    schema: { type: 'string', enum: ['asc', 'desc'] },
  })
  @ApiExtraModels(InvoiceListEntryResponseDto, InvoiceCursorPageResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        {
          type: 'array',
          items: { $ref: getSchemaPath(InvoiceListEntryResponseDto) },
        },
        { $ref: getSchemaPath(InvoiceCursorPageResponseDto) },
      ],
    },
  })
  findAll(
    @Query('pagination') pagination?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('sortField') sortField?: string,
    @Query('sortDirection') sortDirection?: string,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
  ) {
    if (pagination === 'cursor' || cursor) {
      return this.invoiceList.findAllWithCursor(
        {
          search,
          status,
          sortField,
          sortDirection: parseSortDirection(sortDirection),
          limit,
          cursor,
        },
        scopeContext,
      );
    }
    const pageLimit = resolveInvoiceCursorLimit(limit);
    return this.salesService.findAll(
      pageLimit,
      parseListPage(page, pageLimit),
      search,
    );
  }

  @Get('invoices/:id')
  @ApiOkResponse({ type: InvoiceResponseDto })
  findOne(@Param('id') id: string) {
    return this.salesService.findOne(id);
  }
}

import {
  CustomerCreateIdempotencyService,
  IDEMPOTENCY_KEY_HEADER,
} from './customer-create-idempotency.service.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Headers,
  Query,
  Res,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { EraseCustomerDto } from './dto/erase-customer.dto.js';
import {
  ApiOkResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiOperation,
  ApiQuery,
} from '@nestjs/swagger';
import {
  CUSTOM_FIELD_FILTER_DESCRIPTION,
  CustomFieldFilterParams,
  CustomFieldListQuery,
} from '../custom-fields/custom-field-list-query.js';
import { SCOPE_CONTEXT_HEADER } from '../auth/scope-context/scope-context.constants.js';
import { CustomerService } from './customer.service.js';
import { CustomerListService } from './customer-list.service.js';
import { CustomerActivityService } from './activity/customer-activity.service.js';
import { CustomFieldsGdprService } from '../custom-fields/custom-fields-gdpr.service.js';
import { CreateCustomerDto } from './dto/create-customer.dto.js';
import { UpdateCustomerDto } from './dto/update-customer.dto.js';
import { UpdateCustomerPaymentTermsDto } from './dto/update-customer-payment-terms.dto.js';
import { UpdateCustomerCollectiveBillingDto } from './dto/update-customer-collective-billing.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CustomersCappedCountQueryDto,
  FindAllCustomersQueryDto,
} from './dto/find-all-customers-query.dto.js';
import { CustomerActivityQueryDto } from './dto/customer-activity-query.dto.js';
import { CustomerActivityResponseDto } from './dto/customer-activity-response.dto.js';
import { CustomerDetailResponseDto } from './dto/customer-detail-response.dto.js';
import { CustomerResponseDto } from './dto/customer-response.dto.js';
import {
  CustomerErasureRequestDto,
  CustomerErasureStatusDto,
} from './dto/customer-erasure.dto.js';
import {
  CustomerDuplicateCheckQueryDto,
  CustomerDuplicateCheckResponseDto,
} from './dto/customer-duplicate-check.dto.js';
import {
  assertNoPageModeLimit,
  parsePageModeParams,
} from '../common/list-cursor/index.js';
import { ApiPaginatedResponse } from '../common/dto/paginated-response.dto.js';
import {
  ApiListCursorModeQuery,
  ApiListOffsetPaginationQueries,
} from '../common/dto/list-cursor-query.decorator.js';
import { CappedListCountResponseDto } from '../common/dto/list-cursor-response.dto.js';
import {
  QueryBuilder,
  type QueryParams,
} from '../common/utils/query-builder.js';
import { DryRunSupported } from '../dry-run/dry-run.decorators.js';

async function findAllCustomersOffset(
  customerService: CustomerService,
  query: FindAllCustomersQueryDto,
) {
  const { search, type, page, pageSize, sortField, sortDirection } = query;
  const queryParams: QueryParams = {};
  assertNoPageModeLimit(query.limit);
  const pageParams = parsePageModeParams(page, pageSize);
  queryParams.page = pageParams.page;
  queryParams.pageSize = pageParams.pageSize;
  if (sortField) {
    queryParams.sorting = [
      {
        field: sortField,
        direction: sortDirection ?? 'asc',
      },
    ];
  }
  if (type) {
    queryParams.filters = [{ field: 'type', operator: 'equals', value: type }];
  }

  const whitelist = [
    'first_name',
    'last_name',
    'company_name',
    'email',
    'type',
    'phone',
    'address_city',
    'createdAt',
  ];
  const prismaQuery = QueryBuilder.buildPrismaQuery(queryParams, whitelist);
  const pageSizeApplied = prismaQuery.take;
  const result = await customerService.findAll(
    {
      ...prismaQuery,
      orderBy: prismaQuery.orderBy ?? [
        { company_name: 'asc' },
        { last_name: 'asc' },
        { id: 'asc' },
      ],
    },
    search,
    query.restricted,
    query.privacy_stale === 'true',
    query.advertising_blocked === 'true',
    ...(query.picker === 'true' ? ([true] as const) : []),
  );

  return {
    data: result.data,
    meta: {
      total: result.total,
      page: Math.floor(prismaQuery.skip / pageSizeApplied) + 1,
      pageSize: pageSizeApplied,
      pageCount: Math.ceil(result.total / pageSizeApplied),
      ...('similar' in result && result.similar ? { similar: true } : {}),
    },
  };
}

/** File name from customer ID and date only: never a name or contact data (AUT-2674). */
export function buildArt20ExportFilename(customerId: string, now: Date) {
  const safeId = customerId.replace(/[^A-Za-z0-9-]/g, '');
  return `art20-export-${safeId}-${now.toISOString().slice(0, 10)}.json`;
}

@UseGuards(PermissionGuard)
@Controller('customers')
export class CustomerController {
  constructor(
    private readonly customerService: CustomerService,
    private readonly customerList: CustomerListService,
    private readonly customerActivityService: CustomerActivityService,
    private readonly customFieldsGdpr: CustomFieldsGdprService,
    private readonly createIdempotency: CustomerCreateIdempotencyService,
  ) {}

  @Post()
  @DryRunSupported()
  @ApiCreatedResponse({ type: CustomerResponseDto })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Optional. The same key with the same body returns the first response and creates no second customer.',
  })
  create(
    @Body() createCustomerDto: CreateCustomerDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.createIdempotency.run(
      idempotencyKey,
      createCustomerDto,
      () => this.customerService.create(createCustomerDto),
      (customer) => customer.id,
      (id) => this.customerService.findCreated(id),
    );
  }

  @Get('duplicate-check')
  @ApiOperation({
    summary:
      'Existing customers with the same phone number (any spelling), UID or e-mail',
  })
  @ApiOkResponse({ type: CustomerDuplicateCheckResponseDto })
  duplicateCheck(@Query() query: CustomerDuplicateCheckQueryDto) {
    return this.customerService.findDuplicates(query);
  }

  @Get('capped-count')
  @ApiOperation({
    operationId: 'CustomerController_cappedCount',
    description: CUSTOM_FIELD_FILTER_DESCRIPTION,
    summary: 'Bounded match count for the customer list (ADR-0035)',
  })
  @ApiQuery({ type: CustomersCappedCountQueryDto, required: false })
  @ApiHeader({ name: SCOPE_CONTEXT_HEADER, required: true })
  @ApiOkResponse({ type: CappedListCountResponseDto })
  cappedCount(
    @CustomFieldListQuery(CustomersCappedCountQueryDto)
    query: CustomersCappedCountQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @CustomFieldFilterParams() customFields?: URLSearchParams,
  ) {
    return this.customerList.cappedListCount(query, scopeContext, customFields);
  }

  @Get()
  @ApiOperation({
    summary: 'List customers',
    description: CUSTOM_FIELD_FILTER_DESCRIPTION,
  })
  @ApiHeader({
    name: SCOPE_CONTEXT_HEADER,
    required: false,
    description: 'Required in cursor mode (ADR-0038).',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description:
      'Free-text search term for customer name, company name, email, phone, vehicle plate or VIN, or legacy ID',
    schema: { type: 'string' },
  })
  @ApiQuery({
    name: 'type',
    required: false,
    schema: { type: 'string', enum: ['PRIVATE', 'COMPANY'] },
  })
  @ApiQuery({
    name: 'restricted',
    required: false,
    description:
      'Filter by legacy restriction status. Defaults to "false" (hides legacy-restricted customers).',
    schema: { type: 'string', enum: ['true', 'false', 'all'] },
  })
  @ApiQuery({
    name: 'privacy_stale',
    required: false,
    description:
      'Only customers whose latest privacy declaration needs a new signature (computed).',
    schema: { type: 'string', enum: ['true'] },
  })
  @ApiQuery({
    name: 'advertising_blocked',
    required: false,
    description:
      'Only customers with an advertising block or a privacy objection.',
    schema: { type: 'string', enum: ['true'] },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Cursor mode only. Default 50, maximum 100.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiListOffsetPaginationQueries()
  @ApiListCursorModeQuery()
  @ApiPaginatedResponse(CustomerResponseDto)
  async findAll(
    @CustomFieldListQuery(FindAllCustomersQueryDto)
    query: FindAllCustomersQueryDto,
    @Headers(SCOPE_CONTEXT_HEADER) scopeContext?: string,
    @CustomFieldFilterParams() customFields?: URLSearchParams,
  ) {
    if (query.pagination === 'cursor' || query.cursor) {
      return this.customerList.findAllWithCursor(
        query,
        scopeContext,
        customFields,
      );
    }
    await this.customerList.assertNoOffsetCustomFieldFilters(customFields);
    return findAllCustomersOffset(this.customerService, query);
  }

  @Get(':id/activity')
  @ApiOkResponse({ type: CustomerActivityResponseDto })
  getActivity(
    @Param('id') id: string,
    @Query() query: CustomerActivityQueryDto,
  ) {
    return this.customerActivityService.getActivity(id, query);
  }

  @Get(':id')
  @ApiQuery({
    name: 'historyPage',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiQuery({
    name: 'historyLimit',
    required: false,
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiOkResponse({ type: CustomerDetailResponseDto })
  findOne(
    @Param('id') id: string,
    @Query('historyPage') historyPage?: string,
    @Query('historyLimit') historyLimit?: string,
  ) {
    const parsedHistoryPage = historyPage ? parseInt(historyPage, 10) : NaN;
    const parsedHistoryLimit = historyLimit ? parseInt(historyLimit, 10) : NaN;

    return this.customerService.findOne(id, {
      historyPage:
        Number.isFinite(parsedHistoryPage) && parsedHistoryPage > 0
          ? parsedHistoryPage
          : undefined,
      historyLimit:
        Number.isFinite(parsedHistoryLimit) && parsedHistoryLimit > 0
          ? parsedHistoryLimit
          : undefined,
    });
  }

  @Patch(':id')
  @ApiOkResponse({ type: CustomerResponseDto })
  update(
    @Param('id') id: string,
    @Body() updateCustomerDto: UpdateCustomerDto,
  ) {
    return this.customerService.update(id, updateCustomerDto);
  }

  @Patch(':id/payment-terms')
  @ApiOperation({
    operationId: 'CustomerController_updatePaymentTerms',
    summary:
      'Change the payment terms of a customer (accounting, admin, owner)',
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  updatePaymentTerms(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerPaymentTermsDto,
  ) {
    return this.customerService.updatePaymentTerms(id, dto);
  }

  @Patch(':id/collective-billing')
  @ApiOperation({
    operationId: 'CustomerController_updateCollectiveBilling',
    summary:
      'Switch the monthly collective invoice of a customer (accounting, admin, owner)',
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  updateCollectiveBilling(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerCollectiveBillingDto,
  ) {
    return this.customerService.updateCollectiveBilling(id, dto);
  }

  @Post(':id/lift-legacy-restriction')
  @ApiOperation({
    operationId: 'CustomerController_liftLegacyRestriction',
    summary: 'Lift legacy GDPR restriction on a customer (audited)',
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  liftLegacyRestriction(@Param('id') id: string) {
    return this.customerService.liftLegacyRestriction(id);
  }

  @Get(':id/art15-export')
  art15Export(@Param('id') id: string) {
    return this.customFieldsGdpr.exportCustomerArt15Package(id);
  }

  @Get(':id/art20-export')
  async art20Export(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pkg = await this.customFieldsGdpr.exportCustomerArt20Package(id);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${buildArt20ExportFilename(id, new Date())}"`,
    );
    return pkg;
  }

  @Get(':id/erasure-status')
  @ApiOkResponse({ type: CustomerErasureStatusDto })
  erasureStatus(@Param('id') id: string): Promise<CustomerErasureStatusDto> {
    return this.customFieldsGdpr.getCustomerErasureStatus(id);
  }

  @Post(':id/erase-request')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CustomerErasureStatusDto })
  requestErasure(
    @Param('id') id: string,
    @Body() dto: CustomerErasureRequestDto,
  ): Promise<CustomerErasureStatusDto> {
    return this.customFieldsGdpr.requestCustomerErasure(id, dto.receivedOn);
  }

  @Post(':id/erasure-response-complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: CustomerErasureStatusDto })
  completeErasureResponse(
    @Param('id') id: string,
  ): Promise<CustomerErasureStatusDto> {
    return this.customFieldsGdpr.completeErasureResponseTask(id);
  }

  @Post(':id/erase')
  async erase(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: EraseCustomerDto = {},
  ) {
    const result = await this.customFieldsGdpr.eraseCustomerPersonalData(id, {
      confirmOpenReservations: dto.confirmOpenReservations,
    });
    // A repeated erase changed nothing: 200 instead of 201 (AUT-2665).
    if (result.already_erased) {
      res.status(HttpStatus.OK);
    }
    return result;
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.customerService.remove(id);
  }
}

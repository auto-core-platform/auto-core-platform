import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import type { Request } from 'express';
import { Readable } from 'node:stream';
import { ApiHeader, ApiOkResponse, ApiProduces } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LegacyOpenItemCustomerOptionsQueryDto,
  LegacyOpenItemCustomerOptionsResponseDto,
  LegacyOpenItemCustomerSummaryDto,
  LegacyOpenItemCustomerTotalListResponseDto,
  LegacyOpenItemOverdueFlagDto,
  LegacyOpenItemOverdueFlagsDto,
  LegacyOpenItemOverdueFlagsQueryDto,
  LegacyOpenItemListResponseDto,
  LegacyOpenItemListQueryDto,
  LegacyOpenItemQueryDto,
} from './legacy-open-item.dto.js';
import { LegacyOpenItemService } from './legacy-open-item.service.js';

/** Read-only view of the imported legacy open items (no payments, dunning or export rows). */
@UseGuards(PermissionGuard)
@Controller('finance/legacy-open-items')
export class LegacyOpenItemController {
  constructor(private readonly service: LegacyOpenItemService) {}

  @Get()
  @ApiOkResponse({ type: LegacyOpenItemListResponseDto })
  list(@Query() query: LegacyOpenItemListQueryDto) {
    return this.service.list(query, {
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 50,
    });
  }

  @Get('customers')
  @ApiOkResponse({ type: LegacyOpenItemCustomerTotalListResponseDto })
  customerTotals(@Query() query: LegacyOpenItemListQueryDto) {
    return this.service.customerTotals(query, {
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 50,
    });
  }

  @Get('customer-options')
  @ApiOkResponse({ type: LegacyOpenItemCustomerOptionsResponseDto })
  customerOptions(@Query() query: LegacyOpenItemCustomerOptionsQueryDto) {
    return this.service.customerOptions(query);
  }

  @Get('export')
  @ApiProduces('text/csv')
  @Header('Cache-Control', 'no-store')
  @ApiHeader({
    name: 'Accept-Language',
    required: false,
    description: 'Export language (de or en); defaults to the user preference',
  })
  exportCsv(@Query() query: LegacyOpenItemQueryDto, @Req() req: Request) {
    const language = req.get('Accept-Language');
    const locale =
      language && language.trim() !== '*'
        ? req.acceptsLanguages('de', 'en')
        : false;
    const exportLocale =
      locale === 'de' || locale === 'en' ? locale : undefined;
    return new StreamableFile(
      Readable.from(this.service.exportCsv(query, exportLocale)),
      {
        type: 'text/csv; charset=utf-8',
        disposition: 'attachment; filename="legacy-open-items.csv"',
      },
    );
  }

  @Get('overdue-flags')
  @ApiOkResponse({ type: LegacyOpenItemOverdueFlagsDto })
  customerOverdueFlags(@Query() query: LegacyOpenItemOverdueFlagsQueryDto) {
    return this.service.customerOverdueFlags(query.customerIds);
  }

  @Get('customers/:customerId/summary')
  @ApiOkResponse({ type: LegacyOpenItemCustomerSummaryDto })
  customerSummary(@Param('customerId', ResourceIdPipe) customerId: string) {
    return this.service.customerSummary(customerId);
  }

  @Get('customers/:customerId/overdue-flag')
  @ApiOkResponse({ type: LegacyOpenItemOverdueFlagDto })
  customerOverdueFlag(@Param('customerId', ResourceIdPipe) customerId: string) {
    return this.service.customerOverdueFlag(customerId);
  }
}

import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { ApiOkResponse, ApiProduces } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LegacyOpenItemCustomerSummaryDto,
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

  @Get('export')
  @ApiProduces('text/csv')
  @Header('Cache-Control', 'no-store')
  exportCsv(@Query() query: LegacyOpenItemQueryDto) {
    return new StreamableFile(Readable.from(this.service.exportCsv(query)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="legacy-open-items.csv"',
    });
  }

  @Get('customers/:customerId/summary')
  @ApiOkResponse({ type: LegacyOpenItemCustomerSummaryDto })
  customerSummary(@Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.service.customerSummary(customerId);
  }
}

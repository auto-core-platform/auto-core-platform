import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  ListReceivableCustomersQueryDto,
  ListReceivableCustomersResponseDto,
  ListReceivablesQueryDto,
  ListReceivablesResponseDto,
  ReceivablesFilterQueryDto,
  ReceivablesSummaryDto,
} from './receivables.dto.js';
import { ReceivablesService } from './receivables.service.js';

@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/receivables')
export class ReceivablesController {
  constructor(private readonly receivables: ReceivablesService) {}

  @Get()
  @ApiOkResponse({ type: ListReceivablesResponseDto })
  list(@Query() query: ListReceivablesQueryDto) {
    return this.receivables.list(query);
  }

  @Get('customers')
  @ApiOkResponse({ type: ListReceivableCustomersResponseDto })
  customers(@Query() query: ListReceivableCustomersQueryDto) {
    return this.receivables.customers(query);
  }

  @Get('summary')
  @ApiOkResponse({ type: ReceivablesSummaryDto })
  summary(@Query() query: ReceivablesFilterQueryDto) {
    return this.receivables.summary(query);
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="offene-posten.csv"')
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  exportCsv(@Query() query: ReceivablesFilterQueryDto) {
    return this.receivables.exportCsv(query);
  }
}

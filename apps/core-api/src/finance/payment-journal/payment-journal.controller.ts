import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  ListPaymentJournalQueryDto,
  ListPaymentJournalResponseDto,
  PaymentJournalFilterQueryDto,
  PaymentJournalSummaryDto,
} from './payment-journal.dto.js';
import { PaymentJournalService } from './payment-journal.service.js';

@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/payment-journal')
export class PaymentJournalController {
  constructor(private readonly journal: PaymentJournalService) {}

  @Get()
  @ApiOkResponse({ type: ListPaymentJournalResponseDto })
  list(@Query() query: ListPaymentJournalQueryDto) {
    return this.journal.list(query);
  }

  @Get('summary')
  @ApiOkResponse({ type: PaymentJournalSummaryDto })
  summary(@Query() query: PaymentJournalFilterQueryDto) {
    return this.journal.summary(query);
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="zahlungsjournal.csv"')
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string' } })
  exportCsv(@Query() query: PaymentJournalFilterQueryDto) {
    return this.journal.exportCsv(query);
  }
}

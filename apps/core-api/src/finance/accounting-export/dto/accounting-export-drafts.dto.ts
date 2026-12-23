import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { IsCalendarDate } from '../../../common/validation/calendar-date.js';

export class AccountingExportDraftsQueryDto {
  @ApiProperty()
  @IsUUID()
  legalEntityId!: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateFrom?: string;

  @ApiProperty({ example: '2026-01-31' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateTo!: string;
}

export class AccountingExportDraftCountsDto {
  @ApiProperty()
  purchaseInvoices!: number;

  @ApiProperty()
  creditNotes!: number;
}

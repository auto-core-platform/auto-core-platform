import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export class RevenueStatementQueryDto {
  @ApiPropertyOptional({
    description: 'First day (YYYY-MM-DD); default: today at the site.',
  })
  @IsOptional()
  @IsCalendarDate('REVENUE_STATEMENT_PERIOD_INVALID')
  from?: string;

  @ApiPropertyOptional({
    description: 'Last day (YYYY-MM-DD); default: today at the site.',
  })
  @IsOptional()
  @IsCalendarDate('REVENUE_STATEMENT_PERIOD_INVALID')
  to?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A site of the signed-in user (default: the active site).',
  })
  @IsOptional()
  @IsUUID()
  site_id?: string;
}

export class RevenueAmountsDto {
  @ApiProperty({ example: '100.00' }) net!: string;
  @ApiProperty({ example: '20.00' }) vat!: string;
  @ApiProperty({ example: '120.00' }) gross!: string;
}

export class RevenueSourceRowDto extends RevenueAmountsDto {
  @ApiProperty({ enum: ['workshop', 'vehicle_sales', 'other'] })
  source!: 'workshop' | 'vehicle_sales' | 'other';
}

export class RevenueGroupRowDto extends RevenueAmountsDto {
  @ApiProperty({ type: Number, nullable: true })
  revenue_group_id!: number | null;
  @ApiProperty() name!: string;
}

export class RevenueDocumentRowDto extends RevenueAmountsDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ['invoice', 'credit_note', 'credit_note_reversal'],
    description: 'A reversal has the id of the credit note it reverses.',
  })
  kind!: 'invoice' | 'credit_note' | 'credit_note_reversal';
  @ApiProperty() number!: string;
  @ApiProperty({ description: 'Document day (YYYY-MM-DD).' }) date!: string;
  @ApiProperty() customer_name!: string;
  @ApiProperty({ enum: ['workshop', 'vehicle_sales', 'other'] })
  source!: 'workshop' | 'vehicle_sales' | 'other';
}

export class RevenueStatementPeriodDto {
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
}

export class RevenueStatementDto {
  @ApiProperty({ type: RevenueStatementPeriodDto })
  period!: RevenueStatementPeriodDto;
  @ApiProperty() site_id!: string;
  @ApiProperty({
    type: RevenueAmountsDto,
    description: 'Invoices minus credit notes (same as the weekly report).',
  })
  totals!: RevenueAmountsDto;
  @ApiProperty({ type: RevenueAmountsDto, description: 'Invoices only.' })
  invoiced!: RevenueAmountsDto;
  @ApiProperty({
    type: RevenueAmountsDto,
    description: 'Credit notes (negative) and their reversals (positive).',
  })
  credited!: RevenueAmountsDto;
  @ApiProperty({ type: [RevenueSourceRowDto] })
  by_source!: RevenueSourceRowDto[];
  @ApiProperty({ type: [RevenueGroupRowDto] })
  by_revenue_group!: RevenueGroupRowDto[];
  @ApiProperty({ type: [RevenueDocumentRowDto] })
  documents!: RevenueDocumentRowDto[];
}

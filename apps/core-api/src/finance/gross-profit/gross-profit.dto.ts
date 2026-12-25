import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, Matches } from 'class-validator';
import {
  GROSS_PROFIT_ROWS,
  type GrossProfitRowKey,
} from './gross-profit.types.js';

export const GROSS_PROFIT_ALL_SITES = 'ALL';
const UUID_OR_ALL =
  /^(ALL|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class GrossProfitQueryDto {
  @ApiPropertyOptional({
    description: 'Month (YYYY-MM); default: the current month at the site.',
  })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month?: string;

  @ApiPropertyOptional({ enum: ['month', 'ytd'] })
  @IsOptional()
  @IsIn(['month', 'ytd'])
  range?: 'month' | 'ytd';

  @ApiPropertyOptional({
    description: 'A site of the signed-in user, or ALL (default: active site).',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.toUpperCase() === GROSS_PROFIT_ALL_SITES
      ? GROSS_PROFIT_ALL_SITES
      : value,
  )
  @Matches(UUID_OR_ALL)
  site_id?: string;

  @ApiPropertyOptional({
    enum: GROSS_PROFIT_ROWS,
    description: 'Also return the documents behind this row.',
  })
  @IsOptional()
  @IsIn(GROSS_PROFIT_ROWS)
  row?: GrossProfitRowKey;
}

export class GrossProfitFiguresDto {
  @ApiProperty({ description: 'Net revenue (same rules as revenue report).' })
  revenue!: string;
  @ApiProperty({ type: String, nullable: true }) cost!: string | null;
  @ApiProperty() gross_profit!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Of the revenue with a known cost.',
  })
  percent!: string | null;
  @ApiProperty({ description: 'Revenue whose cost is unknown.' })
  revenue_without_cost!: string;
  @ApiProperty({ type: String, nullable: true }) sold_hours!: string | null;
}

export class GrossProfitRowDto {
  @ApiProperty({ enum: GROSS_PROFIT_ROWS }) row!: GrossProfitRowKey;
  @ApiProperty({ type: GrossProfitFiguresDto })
  current!: GrossProfitFiguresDto;
  @ApiProperty({ type: GrossProfitFiguresDto })
  previous!: GrossProfitFiguresDto;
}

export class GrossProfitTotalDto {
  @ApiProperty({ type: GrossProfitFiguresDto })
  current!: GrossProfitFiguresDto;
  @ApiProperty({ type: GrossProfitFiguresDto })
  previous!: GrossProfitFiguresDto;
}

export class GrossProfitPeriodDto {
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
}

export class GrossProfitImportedDto {
  @ApiProperty({
    description:
      'Invoices and credit memos of the previous system; they carry no cost and are not in any figure.',
  })
  current!: number;
  @ApiProperty() previous!: number;
}

export class GrossProfitDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ['invoice', 'credit_note', 'credit_note_reversal'],
  })
  kind!: 'invoice' | 'credit_note' | 'credit_note_reversal';
  @ApiProperty() number!: string;
  @ApiProperty({ description: 'Document day (YYYY-MM-DD).' }) date!: string;
  @ApiProperty() customer_name!: string;
  @ApiProperty() revenue!: string;
  @ApiProperty({ type: String, nullable: true }) cost!: string | null;
  @ApiProperty() gross_profit!: string;
  @ApiProperty() revenue_without_cost!: string;
}

export class GrossProfitReportDto {
  @ApiProperty() month!: string;
  @ApiProperty({ enum: ['month', 'ytd'] }) range!: 'month' | 'ytd';
  @ApiProperty({ type: String, nullable: true, description: 'null: all sites' })
  site_id!: string | null;
  @ApiProperty({ type: GrossProfitPeriodDto }) period!: GrossProfitPeriodDto;
  @ApiProperty({ type: GrossProfitPeriodDto })
  previous_period!: GrossProfitPeriodDto;
  @ApiProperty({ type: [GrossProfitRowDto] }) rows!: GrossProfitRowDto[];
  @ApiProperty({ type: GrossProfitTotalDto }) total!: GrossProfitTotalDto;
  @ApiProperty({ type: GrossProfitImportedDto })
  imported!: GrossProfitImportedDto;
  @ApiPropertyOptional({
    type: [GrossProfitDocumentDto],
    description: 'Documents of the current period behind `row`.',
  })
  documents?: GrossProfitDocumentDto[];
}

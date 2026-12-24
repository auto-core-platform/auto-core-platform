import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ImportEntityType, ImportJobStatus } from '@prisma/client';

export class ImportJobProgressDto {
  @ApiProperty({ enum: ['dry_run', 'apply', 'undo'], nullable: true })
  phase!: 'dry_run' | 'apply' | 'undo' | null;

  @ApiProperty()
  processed_rows!: number;

  @ApiProperty()
  total_rows!: number;

  @ApiProperty({ nullable: true, type: Number })
  eta_seconds!: number | null;
}

export class ImportStockValueTotalsDto {
  @ApiProperty({ description: 'Planned stock value in EUR (two decimals).' })
  total!: string;

  @ApiProperty({ nullable: true, type: String })
  control!: string | null;

  @ApiProperty({ nullable: true, type: String })
  difference!: string | null;
}

export class ImportDocumentTotalsAmountsDto {
  @ApiProperty()
  row_count!: number;

  @ApiProperty({
    description: 'Net total (two decimals; signed for a difference).',
  })
  net!: string;

  @ApiProperty()
  vat!: string;

  @ApiProperty()
  gross!: string;
}

export class ImportDocumentTotalsBucketDto extends ImportDocumentTotalsAmountsDto {
  @ApiProperty({ example: '2019-09' })
  year_month!: string;

  @ApiProperty({ enum: ['INVOICE', 'CREDIT_MEMO'] })
  doc_type!: 'INVOICE' | 'CREDIT_MEMO';

  @ApiProperty({ nullable: true, type: () => ImportDocumentTotalsAmountsDto })
  control!: ImportDocumentTotalsAmountsDto | null;

  @ApiProperty({ nullable: true, type: () => ImportDocumentTotalsAmountsDto })
  difference!: ImportDocumentTotalsAmountsDto | null;
}

export class ImportOpenItemsComparisonDto {
  @ApiProperty()
  current_count!: number;

  @ApiProperty()
  current_sum!: string;

  @ApiProperty({ type: String, nullable: true })
  current_as_of!: string | null;

  @ApiProperty({ type: [String] })
  current_sources!: string[];

  @ApiProperty()
  incoming_count!: number;

  @ApiProperty()
  incoming_sum!: string;

  @ApiProperty()
  removed!: number;

  @ApiProperty()
  added!: number;

  @ApiProperty()
  changed!: number;

  @ApiProperty()
  large_drop!: boolean;

  @ApiProperty()
  source_changed!: boolean;
}

export class ImportJobTotalsDto {
  @ApiProperty()
  rows!: number;

  @ApiProperty()
  create!: number;

  @ApiProperty()
  update!: number;

  @ApiProperty()
  skip!: number;

  @ApiProperty()
  error!: number;

  @ApiPropertyOptional({ type: Number })
  flagged_jumps?: number;

  @ApiPropertyOptional({ type: Number })
  price_below_cost?: number;

  @ApiPropertyOptional({ type: Number })
  price_no_markup?: number;

  @ApiPropertyOptional({ type: () => ImportStockValueTotalsDto })
  stock_value?: ImportStockValueTotalsDto;

  @ApiPropertyOptional({ type: () => [ImportDocumentTotalsBucketDto] })
  document_totals?: ImportDocumentTotalsBucketDto[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  custom_field_counts?: Record<string, number>;

  @ApiPropertyOptional({ type: () => ImportOpenItemsComparisonDto })
  open_items_comparison?: ImportOpenItemsComparisonDto;
}

export class ImportWrittenCountsDto {
  @ApiProperty()
  create!: number;

  @ApiProperty()
  update!: number;
}

export class ImportJobResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ImportEntityType, enumName: 'ImportEntityType' })
  entity_type!: ImportEntityType;

  @ApiProperty()
  source_system!: string;

  @ApiProperty()
  file_name!: string;

  @ApiProperty()
  file_sha256!: string;

  @ApiProperty({ enum: ImportJobStatus, enumName: 'ImportJobStatus' })
  status!: ImportJobStatus;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  mapping!: Record<string, string>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  options!: Record<string, unknown>;

  @ApiProperty({ type: ImportJobTotalsDto })
  totals!: ImportJobTotalsDto;

  @ApiPropertyOptional({
    type: ImportWrittenCountsDto,
    nullable: true,
    description: 'Rows written by an apply that failed; null otherwise.',
  })
  written?: ImportWrittenCountsDto | null;

  @ApiPropertyOptional({
    description:
      'Only on a failed job: whether its written rows can be undone.',
  })
  undoable?: boolean;

  @ApiPropertyOptional({ type: ImportJobProgressDto, nullable: true })
  progress?: ImportJobProgressDto | null;

  @ApiProperty()
  stalled!: boolean;

  @ApiProperty({ nullable: true })
  recovery_hint!: string | null;

  @ApiProperty({ nullable: true })
  created_by!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ nullable: true })
  applied_at!: string | null;
}

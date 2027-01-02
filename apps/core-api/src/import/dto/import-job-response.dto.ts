import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ImportEntityType, ImportJobStatus } from '@prisma/client';
import {
  IMPORT_OPEN_ORDER_REASONS,
  type ImportOpenOrderReason,
} from '../import.types.js';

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

export class ImportVehicleStockGroupDto {
  @ApiProperty()
  site_code!: string;

  @ApiProperty({ description: 'USED, NEW or DEMO.' })
  inventory_role!: string;

  @ApiProperty({ description: 'Tax basis of the purchase.' })
  tax_basis!: string;

  @ApiProperty()
  count!: number;

  @ApiProperty({ description: 'Purchase price as in the file (two decimals).' })
  purchase_price!: string;

  @ApiProperty({
    description: 'Price without deductible VAT plus cost rows (two decimals).',
  })
  net_value!: string;

  @ApiProperty()
  without_price!: number;
}

export class ImportVehicleStockCarDto {
  @ApiProperty()
  external_id!: string;

  @ApiProperty({ nullable: true, type: String })
  vin!: string | null;

  @ApiProperty()
  days_in_stock!: number;
}

export class ImportVehicleStockTotalsDto {
  @ApiProperty({ type: [ImportVehicleStockGroupDto] })
  groups!: ImportVehicleStockGroupDto[];

  @ApiProperty({ type: [ImportVehicleStockCarDto] })
  cars_without_price!: ImportVehicleStockCarDto[];

  @ApiPropertyOptional({
    description:
      'Payer, leasing and driver rows of these cars that end with the import.',
  })
  ended_parties?: number;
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

export class ImportOpenOrderDifferenceDto {
  @ApiProperty({ description: 'External id of the order in the import file.' })
  external_id!: string;

  @ApiProperty({ description: 'ACP order number.' })
  order_number!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Net total the order file announced (two decimals); null when its rows are no longer stored.',
  })
  expected_net!: string | null;

  @ApiProperty({
    description:
      'Net total of the lines at the prices ACP will bill, internal work included.',
  })
  planned_net!: string;

  @ApiProperty()
  task_count!: number;

  @ApiProperty({ description: 'Lines with a price, in ACP and in this file.' })
  line_count!: number;

  @ApiProperty({
    nullable: true,
    enum: IMPORT_OPEN_ORDER_REASONS,
    enumName: 'ImportOpenOrderReason',
    description:
      'LINE_REFUSED: a row of the order was refused. NO_LINES: the file has no lines for it. ROUNDING: a discount was rounded into the unit price. Null when the file does not show the reason.',
  })
  reason!: ImportOpenOrderReason | null;
}

export class ImportOpenOrderCheckDto {
  @ApiProperty({
    description:
      'Imported orders that are still open, and those without lines that are not cancelled.',
  })
  checked!: number;

  @ApiProperty({
    description:
      'Orders without a priced line or with another net total. An order without any amount counts only when a row of it was refused.',
  })
  differing!: number;

  @ApiProperty({
    type: () => [ImportOpenOrderDifferenceDto],
    description: 'At most 200 of them, orders without lines first.',
  })
  orders!: ImportOpenOrderDifferenceDto[];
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

export class ImportOpeningOtherDateDto {
  @ApiProperty()
  rows!: number;

  @ApiProperty({ type: [String] })
  cutover_dates!: string[];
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

  @ApiPropertyOptional({
    type: Number,
    description:
      'Customer dry run: rows whose e-mail another customer uses too; they keep it.',
  })
  shared_email?: number;

  @ApiPropertyOptional({
    type: Number,
    description:
      'Vehicle dry run: new vehicles imported with an unknown model year.',
  })
  unknown_year?: number;

  @ApiPropertyOptional({ type: Number })
  price_below_cost?: number;

  @ApiPropertyOptional({ type: Number })
  price_no_markup?: number;

  @ApiPropertyOptional({
    type: Number,
    description:
      "Supplier price list dry run: updated rows that change only the supplier's article, not the part's price.",
  })
  supplier_offer_only?: number;

  @ApiPropertyOptional({
    type: Number,
    description:
      'Supplier price list dry run: rows waiting until the brand of a part without one is confirmed.',
  })
  brand_unconfirmed?: number;

  @ApiPropertyOptional({ type: () => ImportStockValueTotalsDto })
  stock_value?: ImportStockValueTotalsDto;

  @ApiPropertyOptional({
    type: () => ImportOpeningOtherDateDto,
    description:
      'Stock opening dry run: rows refused because an opening of another cutover date is still in stock.',
  })
  opening_other_date?: ImportOpeningOtherDateDto;

  @ApiPropertyOptional({ type: () => [ImportDocumentTotalsBucketDto] })
  document_totals?: ImportDocumentTotalsBucketDto[];

  @ApiPropertyOptional({
    type: () => ImportOpenOrderCheckDto,
    description:
      'Job of open_order_lines.csv: imported open orders compared with the order file, after the dry run and again after apply.',
  })
  open_orders?: ImportOpenOrderCheckDto;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  custom_field_counts?: Record<string, number>;

  @ApiProperty({ type: ImportVehicleStockTotalsDto, required: false })
  vehicle_stock?: ImportVehicleStockTotalsDto;

  @ApiPropertyOptional({ type: () => ImportOpenItemsComparisonDto })
  open_items_comparison?: ImportOpenItemsComparisonDto;
}

export class ImportWrittenCountsDto {
  @ApiProperty()
  create!: number;

  @ApiProperty()
  update!: number;
}

export class ImportFailedReasonDto {
  @ApiProperty({ description: 'Row error code.' })
  code!: string;

  @ApiPropertyOptional({ description: 'Import field the reason is about.' })
  field?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Values of the text; “…” where the rows differ.',
  })
  params?: Record<string, string>;

  @ApiProperty({ description: 'Failed rows with this reason.' })
  count!: number;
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

  @ApiPropertyOptional({
    type: () => [ImportFailedReasonDto],
    description:
      'Only when reading an applied or failed job: its failed rows by reason, the most frequent first.',
  })
  failed_reasons?: ImportFailedReasonDto[];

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

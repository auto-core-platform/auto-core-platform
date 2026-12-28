import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleInventoryRole, VehicleStockStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { VehicleStockAgeBucket } from '../vehicle-stock-reports.math.js';
import {
  AGE_REPORT_SORT_FIELDS,
  MARGIN_REPORT_SORT_FIELDS,
  sortPattern,
} from '../vehicle-stock-reports.sort.js';

const UUID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One site UUID, or `ALL` for every site the caller is authorized for. */
const REPORT_SITE_PATTERN =
  /^(ALL|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

const MAX_REPORT_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / 100) + 1;

export class VehicleStockAgeReportQueryDto {
  @ApiPropertyOptional({
    format: 'date',
    description:
      'Report day (Europe/Vienna), not in the future. Default: today.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf?: string;

  @ApiPropertyOptional({
    description:
      'Site UUID, or ALL for every authorized site. Default: active site.',
  })
  @IsOptional()
  @Matches(REPORT_SITE_PATTERN)
  siteId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Only the company (legal entity): its sites for stock, its invoices for margin.',
  })
  @IsOptional()
  @Matches(UUID_SHAPE)
  legalEntityId?: string;

  @ApiPropertyOptional({ enum: ['USED', 'NEW', 'DEMO'] })
  @IsOptional()
  @IsIn(['USED', 'NEW', 'DEMO'])
  inventory_role?: VehicleInventoryRole;

  @ApiPropertyOptional({ enum: ['IN_STOCK', 'RESERVED', 'IN_PREP'] })
  @IsOptional()
  @IsIn(['IN_STOCK', 'RESERVED', 'IN_PREP'])
  stock_status?: VehicleStockStatus;

  @ApiPropertyOptional({
    enum: [
      '0_30',
      '31_60',
      '61_90',
      '91_180',
      'over_180',
      'over_90',
      'missing_date',
    ],
  })
  @IsOptional()
  @IsEnum({
    ZERO_TO_THIRTY: '0_30',
    THIRTY_ONE_TO_SIXTY: '31_60',
    SIXTY_ONE_TO_NINETY: '61_90',
    NINETY_ONE_TO_ONE_EIGHTY: '91_180',
    OVER_ONE_EIGHTY: 'over_180',
    OVER_NINETY: 'over_90',
    MISSING_DATE: 'missing_date',
  })
  bucket?: VehicleStockAgeBucket | 'over_90' | 'missing_date';

  @ApiPropertyOptional({
    description: 'Sort as field:direction, e.g. cost_basis:desc',
    enum: AGE_REPORT_SORT_FIELDS.flatMap((field) => [
      `${field}:asc`,
      `${field}:desc`,
    ]),
  })
  @IsOptional()
  @Matches(sortPattern(AGE_REPORT_SORT_FIELDS))
  sort?: string;

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'Only vehicles without a recorded purchase price. Ignored without vehicle_stock.cost.read or vehicle_stock.report.margin.',
  })
  @IsOptional()
  @IsIn(['true'])
  missing_cost?: 'true';

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Search in plate, VIN, make and model',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_REPORT_PAGE, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_REPORT_PAGE)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class VehicleStockMarginReportQueryDto {
  @ApiProperty({ format: 'date' })
  @IsDateString()
  from!: string;

  @ApiProperty({ format: 'date' })
  @IsDateString()
  to!: string;

  @ApiPropertyOptional({
    description:
      'Site UUID, or ALL for every authorized site. Default: active site.',
  })
  @IsOptional()
  @Matches(REPORT_SITE_PATTERN)
  siteId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Only the company (legal entity): its sites for stock, its invoices for margin.',
  })
  @IsOptional()
  @Matches(UUID_SHAPE)
  legalEntityId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only sales of this salesperson (employee).',
  })
  @IsOptional()
  @IsUUID()
  sellerEmployeeId?: string;

  @ApiPropertyOptional({
    description: 'Sort as field:direction, e.g. cost_basis:desc',
    enum: MARGIN_REPORT_SORT_FIELDS.flatMap((field) => [
      `${field}:asc`,
      `${field}:desc`,
    ]),
  })
  @IsOptional()
  @Matches(sortPattern(MARGIN_REPORT_SORT_FIELDS))
  sort?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_REPORT_PAGE, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_REPORT_PAGE)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class VehicleStockReportPaginationMetaDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty() pageCount!: number;
}

export class VehicleStockAgeReportRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() make!: string;
  @ApiProperty() model!: string;
  @ApiProperty() year!: number;
  @ApiProperty({ type: String, nullable: true }) vin!: string | null;
  @ApiProperty({ type: String, nullable: true }) plate!: string | null;
  @ApiProperty({ enum: ['USED', 'NEW', 'DEMO'] })
  inventory_role!: VehicleInventoryRole;
  @ApiProperty({ enum: ['IN_STOCK', 'RESERVED', 'IN_PREP'], nullable: true })
  stock_status!: VehicleStockStatus | null;
  @ApiProperty({ type: Number, nullable: true }) days_in_stock!: number | null;
  @ApiProperty() missing_stock_in_date!: boolean;
  @ApiProperty({ type: String, nullable: true }) stock_in_date!: string | null;
  @ApiProperty({
    type: String,
    enum: ['0_30', '31_60', '61_90', '91_180', 'over_180'],
    nullable: true,
  })
  age_bucket!: VehicleStockAgeBucket | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'null when no purchase price is recorded, also for an opening-balance car with later costs.',
  })
  cost_basis!: string | null;
  @ApiProperty({ type: String, nullable: true }) asking_price!: string | null;
  @ApiProperty({
    type: String,
    enum: ['LISTING', 'SALE_DRAFT'],
    nullable: true,
  })
  asking_price_source!: 'LISTING' | 'SALE_DRAFT' | null;
  @ApiProperty({ type: String, nullable: true }) calculated_profit!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) location!: string | null;
  @ApiProperty({ type: String, nullable: true }) site_id!: string | null;
  @ApiPropertyOptional({
    description: 'Company of the row; only in a business with several.',
  })
  company_name?: string;
}

export class VehicleStockMarginReportRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() sale_number!: string;
  @ApiProperty() vehicle_id!: string;
  @ApiProperty() buyer_name!: string;
  @ApiProperty() make!: string;
  @ApiProperty() model!: string;
  @ApiProperty() year!: number;
  @ApiProperty({ enum: ['USED', 'NEW', 'DEMO'], nullable: true })
  inventory_role!: VehicleInventoryRole | null;
  @ApiProperty() invoice_id!: string;
  @ApiProperty({ type: String, nullable: true }) invoice_number!: string | null;
  @ApiProperty({
    description: 'Invoice date; on a credit note row the credit note date.',
  })
  invoice_date!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Set on a credit note minus row (negative amounts).',
  })
  credit_note_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) credit_note_number!:
    string | null;
  /** AUT-2954: the plus row of a "Storno der Gutschrift"; credit_note_number is its number. */
  @ApiProperty({ type: Boolean, required: false })
  credit_note_reversal?: boolean;
  /** AUT-4605: a supplier bill entered after the sale; only cost, dated on its booking day. */
  @ApiProperty({ type: Boolean, required: false })
  supplier_bill_correction?: boolean;
  /** AUT-3589: a cost or credit booked after the sale; only cost, dated on its booking day. */
  @ApiProperty({ type: Boolean, required: false })
  late_cost?: boolean;
  @ApiProperty() sale_price!: string;
  @ApiProperty({ type: String, nullable: true }) cost_basis_snapshot!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) gross_margin_eur!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) gross_margin_percent!:
    string | null;
  @ApiProperty({ type: Number, nullable: true }) days_to_sell!: number | null;
  @ApiProperty() margin_taxed!: boolean;
  @ApiProperty({ type: String, nullable: true }) site_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) seller_employee_id!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) seller_name!: string | null;
  @ApiPropertyOptional({
    description: 'Company of the row; only in a business with several.',
  })
  company_name?: string;
}

export class VehicleStockMarginSellerTotalsDto {
  @ApiProperty({ type: String, nullable: true }) seller_employee_id!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) seller_name!: string | null;
  @ApiProperty() count!: number;
  @ApiProperty() gross_margin_known_count!: number;
  @ApiProperty() gross_margin_total!: string;
  @ApiProperty() sale_price_total!: string;
}

export class VehicleStockAgeReportTotalsDto {
  @ApiProperty() count!: number;
  @ApiProperty() cost_basis!: string;
  @ApiProperty() missing_cost_count!: number;
  @ApiProperty({ type: Number, nullable: true }) average_days_in_stock!:
    number | null;
  @ApiProperty() over_90_count!: number;
  @ApiProperty() over_90_cost_basis!: string;
  @ApiProperty({ type: Number, nullable: true }) over_90_share_percent!:
    number | null;
}

export class VehicleStockAgeCompanyTotalsDto {
  @ApiProperty() legal_entity_id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() count!: number;
  @ApiProperty() cost_basis!: string;
  @ApiProperty() over_90_count!: number;
  @ApiProperty() over_90_cost_basis!: string;
}

export class VehicleStockAgeReportSummaryDto {
  @ApiProperty() over_90_count!: number;
  @ApiProperty() over_90_cost_basis!: string;
  @ApiProperty() page_calculated_profit_total!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  bucket_counts!: Record<
    '0_30' | '31_60' | '61_90' | '91_180' | 'over_180' | 'missing_date',
    number
  >;
  @ApiProperty({ type: VehicleStockAgeReportTotalsDto })
  totals!: VehicleStockAgeReportTotalsDto;
  @ApiPropertyOptional({ type: [VehicleStockAgeCompanyTotalsDto] })
  by_company?: VehicleStockAgeCompanyTotalsDto[];
}

export class VehicleStockAgeReportResponseDto {
  @ApiProperty({ format: 'date' })
  as_of!: string;

  @ApiProperty({ type: [VehicleStockAgeReportRowDto] })
  data!: VehicleStockAgeReportRowDto[];
  @ApiProperty({ type: VehicleStockReportPaginationMetaDto })
  meta!: VehicleStockReportPaginationMetaDto;
  @ApiProperty({ type: VehicleStockAgeReportSummaryDto })
  summary!: VehicleStockAgeReportSummaryDto;
}

export class VehicleStockMarginRoleTotalsDto {
  @ApiProperty() count!: number;
  @ApiProperty() gross_margin_known_count!: number;
  @ApiProperty() gross_margin_unknown_count!: number;
  @ApiProperty() gross_margin_total!: string;
  @ApiProperty({ type: String, nullable: true }) gross_margin_average!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) gross_margin_percent_average!:
    string | null;
  @ApiProperty() sale_price_total!: string;
  @ApiProperty({ type: String, nullable: true }) sale_price_average!:
    string | null;
  @ApiProperty() cost_basis_total!: string;
  @ApiProperty({ type: String, nullable: true }) cost_basis_average!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) days_to_sell_average!:
    string | null;
}

export class VehicleStockMarginCompanyTotalsDto extends VehicleStockMarginRoleTotalsDto {
  @ApiProperty() legal_entity_id!: string;
  @ApiProperty() name!: string;
}

/** AUT-3579: margin-scheme and standard-VAT sales are recorded separately. */
export class VehicleStockMarginTaxSchemeTotalsDto {
  @ApiProperty({ type: VehicleStockMarginRoleTotalsDto })
  MARGIN!: VehicleStockMarginRoleTotalsDto;
  @ApiProperty({ type: VehicleStockMarginRoleTotalsDto })
  STANDARD!: VehicleStockMarginRoleTotalsDto;
}

export class VehicleStockMarginReportTotalsDto {
  @ApiProperty() count!: number;
  @ApiProperty() gross_margin_known_count!: number;
  @ApiProperty() gross_margin_unknown_count!: number;
  @ApiProperty() gross_margin_total!: string;
  @ApiProperty({ type: String, nullable: true }) gross_margin_average!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) gross_margin_percent_average!:
    string | null;
  @ApiProperty() sale_price_total!: string;
  @ApiProperty({ type: String, nullable: true }) sale_price_average!:
    string | null;
  @ApiProperty() cost_basis_total!: string;
  @ApiProperty({ type: String, nullable: true }) cost_basis_average!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) days_to_sell_average!:
    string | null;
  // prettier-ignore
  @ApiProperty({ type: 'object', additionalProperties: { $ref: '#/components/schemas/VehicleStockMarginRoleTotalsDto' } })
  by_inventory_role!: Record<string, VehicleStockMarginRoleTotalsDto>;
  @ApiProperty({ type: [VehicleStockMarginSellerTotalsDto] })
  by_seller!: VehicleStockMarginSellerTotalsDto[];
  @ApiProperty({ type: VehicleStockMarginTaxSchemeTotalsDto })
  by_tax_scheme!: VehicleStockMarginTaxSchemeTotalsDto;
  @ApiPropertyOptional({ type: [VehicleStockMarginCompanyTotalsDto] })
  by_company?: VehicleStockMarginCompanyTotalsDto[];
}

export class VehicleStockMarginReportResponseDto {
  @ApiProperty({ type: [VehicleStockMarginReportRowDto] })
  data!: VehicleStockMarginReportRowDto[];
  @ApiProperty({ type: VehicleStockReportPaginationMetaDto })
  meta!: VehicleStockReportPaginationMetaDto;
  @ApiProperty({ type: VehicleStockMarginReportTotalsDto })
  totals!: VehicleStockMarginReportTotalsDto;
}

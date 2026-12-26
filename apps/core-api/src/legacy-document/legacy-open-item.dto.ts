import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  LEGACY_OPEN_ITEM_AGE_BUCKETS,
  type LegacyOpenItemAgeBucket,
} from './legacy-open-item-aging.js';
import {
  LEGACY_OPEN_ITEM_SORT_DIRECTIONS,
  LEGACY_OPEN_ITEM_SORT_FIELDS,
  type LegacyOpenItemSortDirection,
  type LegacyOpenItemSortField,
} from './legacy-open-item-sort.js';

export class LegacyOpenItemQueryDto {
  @ApiPropertyOptional({ description: 'Only items past their due date' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;

  @ApiPropertyOptional({
    description:
      'Only receivables without a due date (no credits, payments or settled items)',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  noDueDate?: boolean;

  @ApiPropertyOptional({
    description: 'Also show settled items (remaining 0.00); hidden by default',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeSettled?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  legalEntityId?: string;

  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Document number (prefix), customer name (umlaut and typo tolerant) or remaining or original amount',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: LEGACY_OPEN_ITEM_AGE_BUCKETS,
    description: 'Only overdue items of this age group (days past due)',
  })
  @IsOptional()
  @IsIn(LEGACY_OPEN_ITEM_AGE_BUCKETS)
  bucket?: LegacyOpenItemAgeBucket;

  @ApiPropertyOptional({
    enum: LEGACY_OPEN_ITEM_SORT_FIELDS,
    description: 'Sort column over all pages; also orders the CSV export',
  })
  @IsOptional()
  @IsIn(LEGACY_OPEN_ITEM_SORT_FIELDS)
  sort?: LegacyOpenItemSortField;

  @ApiPropertyOptional({ enum: LEGACY_OPEN_ITEM_SORT_DIRECTIONS })
  @IsOptional()
  @IsIn(LEGACY_OPEN_ITEM_SORT_DIRECTIONS)
  direction?: LegacyOpenItemSortDirection;
}

export class LegacyOpenItemListQueryDto extends LegacyOpenItemQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class LegacyOpenItemInstalmentDto {
  @ApiProperty() due_date!: string;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() overdue!: boolean;
}

export class LegacyOpenItemResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) customer_id!: string | null;
  @ApiProperty() customer_name!: string;
  @ApiProperty({ nullable: true, type: String })
  legal_entity_id!: string | null;
  @ApiProperty() legal_entity_name!: string;
  @ApiProperty() doc_type!: string;
  @ApiProperty() doc_no!: string;
  @ApiProperty() doc_date!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Earliest open instalment, else the due date of the item',
  })
  due_date!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty() original_amount!: string;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() overdue!: boolean;
  @ApiProperty({ description: 'Days past due; 0 when not overdue' })
  days_overdue!: number;
  @ApiProperty({ nullable: true, type: String }) next_due_date!: string | null;
  @ApiProperty({ type: [LegacyOpenItemInstalmentDto] })
  instalments!: LegacyOpenItemInstalmentDto[];
  @ApiProperty() overdue_instalment_count!: number;
  @ApiProperty() overdue_amount!: string;
}

export class LegacyOpenItemTotalsDto {
  @ApiProperty() remaining_amount!: string;
  @ApiProperty({ description: 'Past due part; future instalments excluded' })
  overdue_amount!: string;
}

export class LegacyOpenItemAgeGroupDto {
  @ApiProperty({ enum: LEGACY_OPEN_ITEM_AGE_BUCKETS })
  bucket!: LegacyOpenItemAgeBucket;
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Past due part; future instalments excluded' })
  overdue_amount!: string;
}

export class LegacyOpenItemAgingDto {
  @ApiProperty({ type: [LegacyOpenItemAgeGroupDto] })
  buckets!: LegacyOpenItemAgeGroupDto[];
}

export class LegacyOpenItemLegalEntityDto {
  @ApiProperty() legal_entity_id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty({ description: 'Items in the filtered snapshot' })
  count!: number;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty({ description: 'Past due part; future instalments excluded' })
  overdue_amount!: string;
}

export class LegacyOpenItemListResponseDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Oldest balance date of the current snapshot',
  })
  as_of!: string | null;
  @ApiProperty({
    type: [LegacyOpenItemLegalEntityDto],
    description: 'Legal entities of the current snapshot',
  })
  legal_entities!: LegacyOpenItemLegalEntityDto[];
  @ApiProperty({
    description: 'No current snapshot because the legacy stock was closed',
  })
  closed!: boolean;
  @ApiProperty() page!: number;
  @ApiProperty() page_size!: number;
  @ApiProperty({ description: 'Items in the filtered snapshot' })
  total!: number;
  @ApiProperty({ type: [LegacyOpenItemResponseDto] })
  items!: LegacyOpenItemResponseDto[];
  @ApiProperty({ type: LegacyOpenItemTotalsDto })
  totals!: LegacyOpenItemTotalsDto;
  @ApiProperty({ type: LegacyOpenItemAgingDto })
  aging!: LegacyOpenItemAgingDto;
  @ApiProperty({
    description:
      'Receivables without a due date for customer, legal entity and search',
  })
  no_due_date_count!: number;
}

export class LegacyOpenItemCustomerTotalDto {
  @ApiProperty({ nullable: true, type: String }) customer_id!: string | null;
  @ApiProperty() customer_name!: string;
  @ApiProperty() count!: number;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() overdue_amount!: string;
}

export class LegacyOpenItemCustomerTotalListResponseDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Oldest balance date of the current snapshot',
  })
  as_of!: string | null;
  @ApiProperty({
    type: [LegacyOpenItemLegalEntityDto],
    description: 'Legal entities of the current snapshot',
  })
  legal_entities!: LegacyOpenItemLegalEntityDto[];
  @ApiProperty({
    description: 'No current snapshot because the legacy stock was closed',
  })
  closed!: boolean;
  @ApiProperty({ type: [LegacyOpenItemCustomerTotalDto] })
  items!: LegacyOpenItemCustomerTotalDto[];
  @ApiProperty() page!: number;
  @ApiProperty() page_size!: number;
  @ApiProperty({ description: 'Customers in the filtered snapshot' })
  total!: number;
  @ApiProperty({ type: LegacyOpenItemTotalsDto })
  totals!: LegacyOpenItemTotalsDto;
  @ApiProperty({ type: LegacyOpenItemAgingDto })
  aging!: LegacyOpenItemAgingDto;
  @ApiProperty({
    description:
      'Receivables without a due date for customer, legal entity and search',
  })
  no_due_date_count!: number;
}

export class LegacyOpenItemCustomerOptionsQueryDto {
  @ApiPropertyOptional({ maxLength: 100, description: 'Customer name part' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only this customer, to name a preselected filter',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

export class LegacyOpenItemCustomerOptionDto {
  @ApiProperty() customer_id!: string;
  @ApiProperty() customer_name!: string;
}

export class LegacyOpenItemCustomerOptionsResponseDto {
  @ApiProperty({ type: [LegacyOpenItemCustomerOptionDto] })
  options!: LegacyOpenItemCustomerOptionDto[];
  @ApiProperty({ description: 'More customers match than are listed' })
  has_more!: boolean;
}

export class LegacyOpenItemCustomerSummaryDto {
  @ApiProperty() customer_id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Oldest balance date over the legal entities',
  })
  as_of!: string | null;
  @ApiProperty({ description: 'The legal entities have different dates' })
  mixed_as_of!: boolean;
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Items with a positive remaining amount' })
  debit_count!: number;
  @ApiProperty() overdue_count!: number;
  @ApiProperty() net_open_amount!: string;
  @ApiProperty() currency!: string;
}

/** Amount-free hint for roles without the legacy open items read permission. */
export class LegacyOpenItemOverdueFlagDto {
  @ApiProperty() customer_id!: string;
  @ApiProperty() has_overdue!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Snapshot date, set only when legacy items are overdue',
  })
  as_of!: string | null;
}

/** Both hit lists of the workshop search hold 100 rows each. */
const OVERDUE_FLAGS_MAX_IDS = 200;

export class LegacyOpenItemOverdueFlagsQueryDto {
  @ApiProperty({
    description: `Comma-separated customer ids, at most ${OVERDUE_FLAGS_MAX_IDS}`,
    type: String,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @ArrayMaxSize(OVERDUE_FLAGS_MAX_IDS)
  @IsUUID(undefined, { each: true })
  customerIds!: string[];
}

export class LegacyOpenItemOverdueCustomerDto {
  @ApiProperty() customer_id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Snapshot date, set only when legacy items are overdue',
  })
  as_of!: string | null;
}

/** Amount-free: only those of the asked customers that have something overdue. */
export class LegacyOpenItemOverdueFlagsDto {
  @ApiProperty({ type: [LegacyOpenItemOverdueCustomerDto] })
  customers!: LegacyOpenItemOverdueCustomerDto[];
}

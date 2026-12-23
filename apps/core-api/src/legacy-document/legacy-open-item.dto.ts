import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class LegacyOpenItemQueryDto {
  @ApiPropertyOptional({ description: 'Only items past their due date' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;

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

  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Document number (prefix) or customer name (first name, last name or company)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;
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
  @ApiProperty() doc_type!: string;
  @ApiProperty() doc_no!: string;
  @ApiProperty() doc_date!: string;
  @ApiProperty({ nullable: true, type: String }) due_date!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty() original_amount!: string;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() overdue!: boolean;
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

export class LegacyOpenItemListResponseDto {
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty() page!: number;
  @ApiProperty() page_size!: number;
  @ApiProperty({ description: 'Items in the filtered snapshot' })
  total!: number;
  @ApiProperty({ type: [LegacyOpenItemResponseDto] })
  items!: LegacyOpenItemResponseDto[];
  @ApiProperty({ type: LegacyOpenItemTotalsDto })
  totals!: LegacyOpenItemTotalsDto;
}

export class LegacyOpenItemCustomerTotalDto {
  @ApiProperty({ nullable: true, type: String }) customer_id!: string | null;
  @ApiProperty() customer_name!: string;
  @ApiProperty() count!: number;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() overdue_amount!: string;
}

export class LegacyOpenItemCustomerTotalListResponseDto {
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty({ type: [LegacyOpenItemCustomerTotalDto] })
  items!: LegacyOpenItemCustomerTotalDto[];
  @ApiProperty() page!: number;
  @ApiProperty() page_size!: number;
  @ApiProperty({ description: 'Customers in the filtered snapshot' })
  total!: number;
  @ApiProperty({ type: LegacyOpenItemTotalsDto })
  totals!: LegacyOpenItemTotalsDto;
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
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty() count!: number;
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

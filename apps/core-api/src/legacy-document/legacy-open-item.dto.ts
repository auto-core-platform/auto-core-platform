import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class LegacyOpenItemQueryDto {
  @ApiPropertyOptional({ description: 'Only items past their due date' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;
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
}

export class LegacyOpenItemCustomerTotalDto {
  @ApiProperty({ nullable: true, type: String }) customer_id!: string | null;
  @ApiProperty() customer_name!: string;
  @ApiProperty() count!: number;
  @ApiProperty() remaining_amount!: string;
}

export class LegacyOpenItemTotalsDto {
  @ApiProperty() remaining_amount!: string;
  @ApiProperty({ type: [LegacyOpenItemCustomerTotalDto] })
  by_customer!: LegacyOpenItemCustomerTotalDto[];
}

export class LegacyOpenItemListResponseDto {
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty({ type: [LegacyOpenItemResponseDto] })
  items!: LegacyOpenItemResponseDto[];
  @ApiProperty({ type: LegacyOpenItemTotalsDto })
  totals!: LegacyOpenItemTotalsDto;
}

export class LegacyOpenItemCustomerSummaryDto {
  @ApiProperty() customer_id!: string;
  @ApiProperty({ nullable: true, type: String }) as_of!: string | null;
  @ApiProperty() count!: number;
  @ApiProperty() overdue_count!: number;
  @ApiProperty() net_open_amount!: string;
  @ApiProperty() currency!: string;
}

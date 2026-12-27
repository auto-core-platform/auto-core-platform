import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export class InventoryValueQueryDto {
  @ApiPropertyOptional({
    format: 'date',
    description: 'Stichtag (Europe/Vienna calendar day); today when omitted.',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  date?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Legal entity; the active site’s when omitted.',
  })
  @IsOptional()
  @IsUUID()
  legalEntityId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'One site of the legal entity; all sites when omitted.',
  })
  @IsOptional()
  @IsUUID()
  siteId?: string;
}

export class InventoryValueOptionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class InventoryValueRowDto {
  @ApiProperty()
  itemId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  unit!: string;

  @ApiProperty({ example: '3' })
  quantity!: string;

  @ApiProperty({ type: String, nullable: true, example: '12.5000' })
  averageUnitCost!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '37.50' })
  value!: string | null;

  @ApiProperty({
    description: 'Ledger stock; differs when units never got a price.',
  })
  stockQuantity!: string;
}

export class InventoryValueLateDifferencesDto {
  @ApiProperty({ example: '-2' })
  quantity!: string;

  @ApiProperty({ example: '-25.00' })
  value!: string;

  @ApiProperty({ description: 'Late rows without a cost.' })
  unvaluedCount!: number;
}

export class InventoryValueReportDto {
  @ApiProperty({ format: 'date' })
  date!: string;

  @ApiProperty({ format: 'date' })
  today!: string;

  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty({ type: String, nullable: true })
  siteId!: string | null;

  @ApiProperty({ type: [InventoryValueOptionDto] })
  legalEntities!: InventoryValueOptionDto[];

  @ApiProperty({ type: [InventoryValueOptionDto] })
  sites!: InventoryValueOptionDto[];

  @ApiProperty({ type: [InventoryValueRowDto] })
  rows!: InventoryValueRowDto[];

  @ApiProperty({ example: '1234.50' })
  totalValue!: string;

  @ApiProperty({ description: 'Items with stock but no average price.' })
  unvaluedCount!: number;

  @ApiProperty({ type: InventoryValueLateDifferencesDto, nullable: true })
  lateCountDifferences!: InventoryValueLateDifferencesDto | null;

  @ApiProperty({ description: '`totalValue` plus the late count differences.' })
  totalValueWithLate!: string;
}

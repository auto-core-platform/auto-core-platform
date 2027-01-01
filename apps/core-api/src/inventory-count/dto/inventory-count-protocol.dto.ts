import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  InventoryCountScope,
  InventoryCountStatus,
  StockAdjustmentValueSource,
} from '@prisma/client';

export class InventoryCountProtocolLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty() locationCode!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty() unit!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) expectedQty!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) countedQty!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) difference!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) unitValue!:
    string | null;
  @ApiPropertyOptional({ enum: StockAdjustmentValueSource, nullable: true })
  valueSource!: StockAdjustmentValueSource | null;
  @ApiPropertyOptional({ type: String, nullable: true }) stockValue!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) differenceValue!:
    string | null;
  @ApiProperty({ enum: ['COUNTED', 'ASSUMED_ZERO', 'NOT_COUNTED'] })
  countKind!: 'COUNTED' | 'ASSUMED_ZERO' | 'NOT_COUNTED';
  @ApiProperty({ enum: ['NONE', 'DONE', 'MISSING', 'NOT_BOOKED'] })
  recount!: 'NONE' | 'DONE' | 'MISSING' | 'NOT_BOOKED';
  @ApiPropertyOptional({ type: String, nullable: true }) countedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) countedAt!:
    string | null;
}

export class InventoryCountProtocolTotalsDto {
  @ApiPropertyOptional({ type: String, nullable: true }) stockValue!:
    string | null;
  @ApiProperty() surplusValue!: string;
  @ApiProperty() shortageValue!: string;
  @ApiProperty() balanceValue!: string;
}

export class InventoryCountProtocolDto {
  @ApiProperty() countNumber!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) description!:
    string | null;
  @ApiProperty({ enum: InventoryCountStatus }) status!: InventoryCountStatus;
  @ApiProperty() companyName!: string;
  @ApiProperty() siteName!: string;
  @ApiProperty({ enum: InventoryCountScope }) scope!: InventoryCountScope;
  @ApiPropertyOptional({ type: String, nullable: true }) rootLocationCode!:
    string | null;
  @ApiProperty() itemCount!: number;
  @ApiProperty() effectiveDate!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) openedAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) openedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) completedAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) completedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) postedAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) postingDate!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) postedByName!:
    string | null;
  @ApiProperty({ type: [String] }) counterNames!: string[];
  @ApiProperty({ enum: ['FIXED', 'PROVISIONAL', 'NOT_RECORDED'] })
  valuation!: 'FIXED' | 'PROVISIONAL' | 'NOT_RECORDED';
  @ApiProperty({
    description: 'False without the right to purchase prices: no values.',
  })
  valuesVisible!: boolean;
  @ApiProperty({ type: [InventoryCountProtocolLineDto] })
  lines!: InventoryCountProtocolLineDto[];
  @ApiPropertyOptional({
    type: InventoryCountProtocolTotalsDto,
    nullable: true,
  })
  totals!: InventoryCountProtocolTotalsDto | null;
  @ApiProperty() unvaluedCount!: number;
  @ApiProperty() uncountedCount!: number;
  @ApiProperty() assumedZeroCount!: number;
  @ApiProperty() recountMissingCount!: number;
  @ApiProperty() notBookedCount!: number;
}

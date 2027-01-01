import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  InventoryCountScope,
  InventoryCountStatus,
  StockAdjustmentValueSource,
} from '@prisma/client';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';

export class InventoryCountEntryResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() quantity!: string;
  @ApiProperty() countedAt!: string;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) countedByUserId!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) countedByUserName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) installationId!:
    string | null;
  @ApiProperty() assumedZero!: boolean;
  @ApiProperty() ledgerSeqAtCount!: string;
}

export class InventoryCountLineResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() catalogItemId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty({ description: 'Unit of the catalog item (pcs, l, ...).' })
  unit!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) ean!: string | null;
  @ApiProperty({ type: [String] }) oemNormalized!: string[];
  @ApiProperty() locationId!: string;
  @ApiProperty() locationCode!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Hidden (null) while a blind count is in progress.',
  })
  expectedQtySnapshot!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Unit value the difference is booked at (posted: was booked at); null without a valuation basis.',
  })
  unitCost!: string | null;
  @ApiPropertyOptional({
    enum: StockAdjustmentValueSource,
    nullable: true,
    description: 'Source of unitCost: average cost (AVG) or last EK (LAST_EK).',
  })
  unitCostSource!: StockAdjustmentValueSource | null;
  @ApiProperty() addedOnScanner!: boolean;
  @ApiProperty() addedOnWeb!: boolean;
  @ApiProperty({
    description: 'A reviewer asked for this line to be counted again.',
  })
  recountRequested!: boolean;
  @ApiProperty({
    description:
      'The latest count is far off the quantity at opening (tolerance 50 %); entering the same quantity twice confirms it. Also set on blind counts, which hide the quantity itself.',
  })
  implausible!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) countedQty!:
    string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'On-hand when the latest entry was counted (counting, completed or posted counts; hidden on blind counts while counting).',
  })
  onHandAtCount!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Difference posting books (counting/completed) or booked (posted): counted minus on-hand at count.',
  })
  bookingDifference!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Net stock movement on this bin between countedAt and when the entry was recorded (createdAt); null when zero or hidden.',
  })
  movedBetweenCountAndEntry!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Completed counts: number of another stocktake that already booked this bin after it was counted. Posting is blocked until the line is counted again.',
  })
  alreadyBookedByCountNumber!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Workshop order ID when this line sits in a staging tote assigned to an order.',
  })
  stagingOrderId!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Workshop order number (e.g. WO-2026-0070) when this line sits in a staging tote assigned to an order.',
  })
  stagingOrderNumber!: string | null;
  @ApiProperty({
    description:
      'True when parts are currently staged for a workshop order on this item and bin (skipped by "Count as 0").',
  })
  hasStagedParts!: boolean;
  @ApiProperty({ type: [InventoryCountEntryResponseDto] })
  entries!: InventoryCountEntryResponseDto[];
}

export class InventoryCountResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() countNumber!: string;
  @ApiProperty() siteId!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) description!:
    string | null;
  @ApiProperty({ enum: InventoryCountScope }) scope!: InventoryCountScope;
  @ApiPropertyOptional({ type: String, nullable: true }) rootLocationId!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) rootLocationCode!:
    string | null;
  @ApiProperty({ type: [String] }) itemIds!: string[];
  @ApiProperty() effectiveDate!: string;
  @ApiProperty() blindCount!: boolean;
  @ApiProperty({ enum: InventoryCountStatus }) status!: InventoryCountStatus;
  @ApiProperty() version!: number;
  @ApiProperty({ type: [String] }) finishedCounterIds!: string[];
  @ApiPropertyOptional({ type: String, nullable: true }) openedAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) completedAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) postedAt!:
    string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Day the differences are booked on (YYYY-MM-DD).',
  })
  postingDate!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) cancelledAt!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) cancelReason!:
    string | null;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) createdByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) openedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) completedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) postedByName!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) cancelledByName!:
    string | null;
  @ApiProperty() lineCount!: number;
  @ApiProperty() countedLineCount!: number;
  @ApiProperty({ type: [InventoryCountLineResponseDto] })
  lines!: InventoryCountLineResponseDto[];
}

export class InventoryCountRecountRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() countNumber!: string;
}

export class InventoryCountPostResponseDto extends InventoryCountResponseDto {
  @ApiPropertyOptional({
    type: () => InventoryCountRecountRefDto,
    nullable: true,
    description: 'New count created for the lines posting left out.',
  })
  recountCount?: InventoryCountRecountRefDto | null;
}

export class InventoryCountCursorPageResponseDto {
  @ApiProperty({ type: [InventoryCountResponseDto] })
  data!: InventoryCountResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class InventoryCountPostingDeviationDto {
  @ApiProperty({
    description: 'Count line the posting books a difference for.',
  })
  lineId!: string;
  @ApiProperty({
    description: 'Difference that is booked (negative = shortage).',
  })
  difference!: string;
  @ApiProperty({ description: 'Value of the difference at the booking cost.' })
  value!: string;
}

export class InventoryCountPostingBlockedLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() locationCode!: string;
  @ApiProperty({
    description: 'Other stocktake that already booked this bin.',
  })
  bookedByCountNumber!: string;
}

export class InventoryCountBlockingOrderDto {
  @ApiProperty({ enum: ['WORKSHOP', 'SALES', 'TRANSFER'] })
  kind!: 'WORKSHOP' | 'SALES' | 'TRANSFER';
  @ApiProperty() orderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty({ description: 'Quantity this order holds in the bin.' })
  quantity!: string;
}

export class InventoryCountReservedBlockedLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() locationCode!: string;
  @ApiProperty({ description: 'Reserved plus staged quantity of the bin.' })
  reservedQuantity!: string;
  @ApiProperty({ description: 'Stock the bin would have after posting.' })
  quantityAfterPosting!: string;
  @ApiProperty({ type: () => [InventoryCountBlockingOrderDto] })
  orders!: InventoryCountBlockingOrderDto[];
}

export class InventoryCountPostingPreviewDto {
  @ApiProperty({ description: 'Lines posting would book an adjustment for.' })
  positionCount!: number;
  @ApiProperty({ description: 'Value of those differences at cost price.' })
  totalValue!: string;
  @ApiProperty({ description: 'Stichtag of the count (YYYY-MM-DD).' })
  effectiveDate!: string;
  @ApiProperty({
    description:
      'The count date lies in the past and its period is open, so the differences can be booked on it.',
  })
  countDateBookable!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Lock date (YYYY-MM-DD) that keeps the differences from being booked on the count date.',
  })
  countDateLockedUntil!: string | null;
  @ApiProperty({
    description:
      'Stock movements of the site after the Stichtag day. They are kept, whatever day posting books on.',
  })
  movementsSinceEffectiveDate!: number;
  @ApiProperty({ description: 'Lines with a surplus (counted above on-hand).' })
  surplusCount!: number;
  @ApiProperty({ description: 'Value of all surpluses (positive).' })
  surplusValue!: string;
  @ApiProperty({
    description: 'Lines with a shortage (counted below on-hand).',
  })
  shortageCount!: number;
  @ApiProperty({ description: 'Value of all shortages (negative).' })
  shortageValue!: string;
  @ApiProperty({
    type: () => [InventoryCountPostingBlockedLineDto],
    description:
      'Lines another stocktake already booked after they were counted; posting is refused until they are counted again.',
  })
  alreadyBooked!: InventoryCountPostingBlockedLineDto[];
  @ApiProperty({
    type: () => [InventoryCountReservedBlockedLineDto],
    description:
      'Lines whose shortage would fall below reserved; they are not part of the counts and values above.',
  })
  blocked!: InventoryCountReservedBlockedLineDto[];
  @ApiProperty({
    description: 'Value of the differences of the blocked lines.',
  })
  blockedValue!: string;
  @ApiProperty({
    type: () => [InventoryCountPostingDeviationDto],
    description: 'Up to five lines with the largest absolute value.',
  })
  topDeviations!: InventoryCountPostingDeviationDto[];
}

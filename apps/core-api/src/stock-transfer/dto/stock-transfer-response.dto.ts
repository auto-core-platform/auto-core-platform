import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StockTransferReturnReason, StockTransferStatus } from '@prisma/client';

export class StockTransferLineBinAvailabilityDto {
  @ApiProperty()
  locationId!: string;

  @ApiProperty({ example: 'QA-BIN-MAIN-01' })
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '5.000' })
  qty!: string;
}

export class StockTransferLineSourceBinDto {
  @ApiProperty()
  locationId!: string;

  @ApiProperty({ example: 'A01' })
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '3' })
  quantity!: string;

  @ApiProperty({ example: '0' })
  returnedQty!: string;
}

export class StockTransferLineResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  catalogItemId!: string;

  @ApiProperty({ type: String, nullable: true, example: 'OF-1043-VOL' })
  sku!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Oil Filter' })
  name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'pcs',
    description: 'Unit of the part; decides whole pieces vs. decimals.',
  })
  unit!: string | null;

  @ApiProperty({ example: '5.000' })
  requestedQty!: string;

  @ApiProperty({ example: '5.000' })
  approvedQty!: string;

  @ApiProperty({ example: '5.000' })
  shippedQty!: string;

  @ApiProperty({ example: '5.000' })
  receivedQty!: string;

  @ApiProperty({ example: '0.000' })
  returnedQty!: string;

  @ApiProperty({
    example: '0.000',
    description: 'Reported as not arrived, not resolved yet (AUT-3542).',
  })
  missingQty!: string;

  @ApiProperty({ example: '0.000', description: 'Written off as lost.' })
  lostQty!: string;

  @ApiProperty({
    description: 'Announced return not yet accepted by the source site',
  })
  returningQty!: string;

  @ApiProperty({
    description: 'Part of returnedQty held in the blocked location',
  })
  blockedQty!: string;

  @ApiProperty({ type: String, nullable: true })
  wrongItemNote!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sourceLocationId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  destLocationId!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'QA-BIN-MAIN-01' })
  fromBinCode!: string | null;

  @ApiProperty({ type: String, nullable: true })
  fromBinName!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'QA-BIN-GRZ-01' })
  toBinCode!: string | null;

  @ApiProperty({ type: String, nullable: true })
  toBinName!: string | null;

  @ApiProperty({
    type: [StockTransferLineSourceBinDto],
    nullable: true,
    description:
      'Bins of a line shipped from several bins; null otherwise. Source-site members only.',
  })
  sourceBins!: StockTransferLineSourceBinDto[] | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '5.000',
    description:
      'Available at the source site (on hand minus reserved). Only on detail reads of REQUESTED/APPROVED transfers for source-site members.',
  })
  availableQty!: string | null;

  @ApiProperty({
    type: [StockTransferLineBinAvailabilityDto],
    nullable: true,
  })
  availableByBin!: StockTransferLineBinAvailabilityDto[] | null;
}

export class StockTransferJobReservationDto {
  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty({ example: 'WO-1001' })
  workshopOrderNumber!: string;

  @ApiProperty({ example: '1' })
  reservedQty!: string;

  @ApiProperty({
    type: String,
    enum: ['CANCELLED', 'INVOICED'],
    nullable: true,
    description:
      'Set when the order is cancelled or invoiced: nothing was reserved.',
  })
  skipped!: 'CANCELLED' | 'INVOICED' | null;
}

export class StockTransferResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  transferNumber!: string;

  @ApiProperty()
  fromSiteId!: string;

  @ApiProperty({ type: String, nullable: true })
  fromSiteName!: string | null;

  @ApiProperty()
  toSiteId!: string;

  @ApiProperty({ type: String, nullable: true })
  toSiteName!: string | null;

  @ApiProperty({ enum: StockTransferStatus })
  status!: StockTransferStatus;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  requestedByUserId!: string;

  @ApiProperty()
  requestedByMe!: boolean;

  @ApiProperty({ type: String, nullable: true })
  approvedByUserId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  shippedByUserId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  receivedByUserId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  rejectReason!: string | null;

  @ApiProperty({ type: String, nullable: true })
  cancelReason!: string | null;

  @ApiProperty({ enum: StockTransferReturnReason, nullable: true })
  returnReason!: StockTransferReturnReason | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-15',
    description: 'Needed-by date (YYYY-MM-DD).',
  })
  neededBy!: string | null;

  @ApiProperty({ type: String, nullable: true })
  workshopOrderId!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'WO-1001' })
  workshopOrderNumber!: string | null;

  @ApiPropertyOptional({
    type: StockTransferJobReservationDto,
    nullable: true,
    description:
      'Only in the answer of a receive: what was reserved for the workshop order of the transfer.',
  })
  jobReservation?: StockTransferJobReservationDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ type: [StockTransferLineResponseDto] })
  lines!: StockTransferLineResponseDto[];
}

export class StockTransferOpenStepsResponseDto {
  @ApiProperty({
    example: 3,
    description:
      'Transfer steps the caller can act on at the site: approve/reject (OWNER/ADMIN) and ship at the source, receive at the destination.',
  })
  count!: number;
}

export class StockTransferHistoryLineDto {
  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ example: '2' })
  quantity!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'A01',
    description:
      'Source bin of a shipped or returned quantity; source-site members only.',
  })
  binCode!: string | null;

  @ApiPropertyOptional({
    description: 'CHANGED only: the quantity before the edit.',
  })
  previousQuantity?: string;
}

export class StockTransferHistoryRelatedDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'TR-2030-0002' })
  number!: string;
}

export class StockTransferHistoryEventDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: [
      'REQUESTED',
      'APPROVED',
      'REJECTED',
      'CANCELLED',
      'SHIPPED',
      'RECEIVED',
      'RETURN_ANNOUNCED',
      'RETURN_BLOCKED',
      'RETURNED',
      'LOST',
      'CHANGED',
      'REMAINDER_LATER',
      'REMAINDER_DROPPED',
      'FOLLOW_UP_OF',
    ],
  })
  kind!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null for steps from before step times were recorded',
  })
  occurredAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  actorName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: [StockTransferHistoryLineDto] })
  lines!: StockTransferHistoryLineDto[];

  @ApiPropertyOptional({
    enum: ['note', 'neededBy', 'workshopOrder'],
    isArray: true,
  })
  changedFields?: string[];

  @ApiPropertyOptional({ type: StockTransferHistoryRelatedDto })
  relatedTransfer?: StockTransferHistoryRelatedDto;
}

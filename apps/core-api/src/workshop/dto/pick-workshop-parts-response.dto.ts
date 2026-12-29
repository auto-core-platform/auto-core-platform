import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsUUID } from 'class-validator';

export class PickWorkshopPartAllocationResponseDto {
  @ApiProperty({ format: 'uuid' })
  sourceLocationId!: string;

  @ApiProperty({ example: 2, minimum: 1 })
  quantity!: number;

  @ApiProperty()
  referenceId!: string;
}

export class PickWorkshopPartMovedLineResponseDto {
  @ApiProperty({ format: 'uuid' })
  workshopTaskLineItemId!: string;

  @ApiProperty({ example: 4, minimum: 1 })
  movedQuantity!: number;

  @ApiProperty({
    type: () => [PickWorkshopPartAllocationResponseDto],
  })
  allocations!: PickWorkshopPartAllocationResponseDto[];
}

export class PickWorkshopPartsResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  stagingLocationId!: string;

  @ApiProperty({ example: 'WO-PICK-<order-id>-<timestamp>' })
  transferGroupId!: string;

  @ApiProperty({
    type: () => [PickWorkshopPartMovedLineResponseDto],
  })
  movedLines!: PickWorkshopPartMovedLineResponseDto[];
}

export class WorkshopPickAvailabilityLocationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'A-01' })
  code!: string;

  @ApiProperty({ example: 'Regal A, Fach 01' })
  name!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the parent location (warehouse or shelf).',
  })
  parentName!: string | null;
}

export class WorkshopPickAvailabilityBinDto extends WorkshopPickAvailabilityLocationDto {
  @ApiProperty({
    example: '1',
    description: 'Taken from this bin when the pick names none.',
  })
  planned!: string;

  @ApiProperty({
    example: '3',
    description: 'The most the line can take from this bin.',
  })
  available!: string;
}

export class WorkshopPickAvailabilityPurchaseOrderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'PO-2026-0007' })
  number!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-12-22',
    description: 'Expected delivery day of the purchase order.',
  })
  expectedDeliveryDate!: string | null;
}

export class ReleaseOrderedPickLineResponseDto {
  @ApiProperty({ format: 'uuid' })
  lineId!: string;

  @ApiProperty({
    example: '4',
    description: 'Quantity released from the order binding (0 when none).',
  })
  released!: string;
}

export class WorkshopPickAvailabilityLineDto {
  @ApiProperty({ format: 'uuid' })
  workshopTaskLineItemId!: string;

  @ApiProperty({ example: '2', description: 'Quantity still to be picked.' })
  remaining!: string;

  @ApiProperty({
    example: '1',
    description:
      'Quantity that neither an open reservation nor free stock at the active site covers (Fehlmenge). 0 when covered.',
  })
  shortage!: string;

  @ApiProperty({
    example: '2',
    description: 'Quantity an open reservation already holds for the line.',
  })
  reserved!: string;

  @ApiProperty({
    example: '5',
    description: 'Free stock of the article at the active site.',
  })
  available!: string;

  @ApiProperty({
    example: '4',
    description:
      'Quantity bound to an open requisition or purchase order, without delivered pieces. Not pickable until released (AUT-2762).',
  })
  ordered!: string;

  @ApiProperty({
    example: '1',
    description:
      'Part of `ordered` not ordered yet: only requisitioned or on a draft purchase order.',
  })
  requested!: string;

  @ApiProperty({
    example: '4',
    description:
      'Part of the ordered quantity that "Aus Lager nehmen" can release (not yet received or staged).',
  })
  releasable!: string;

  @ApiProperty({
    type: () => WorkshopPickAvailabilityPurchaseOrderDto,
    nullable: true,
    description:
      'Sent purchase order carrying the ordered quantity; null while nothing has been sent.',
  })
  purchaseOrder!: WorkshopPickAvailabilityPurchaseOrderDto | null;

  @ApiProperty({
    type: () => WorkshopPickAvailabilityLocationDto,
    nullable: true,
    description:
      'Source bin: the reservation bin, else the bin with the most free stock. Null without stock.',
  })
  location!: WorkshopPickAvailabilityLocationDto | null;

  @ApiProperty({
    type: () => [WorkshopPickAvailabilityBinDto],
    description:
      'Bins the line can be picked from; those with a planned quantity first.',
  })
  bins!: WorkshopPickAvailabilityBinDto[];
}

export class WorkshopPickAvailabilityResponseDto {
  @ApiProperty({ type: () => [WorkshopPickAvailabilityLineDto] })
  lines!: WorkshopPickAvailabilityLineDto[];
}

export class WorkshopPickShortagesQueryDto {
  @ApiProperty({
    type: String,
    description:
      'Comma-separated workshop order ids (1 to 100) of the visible pick queue page.',
    example: '3f1c2d0e-7b1a-4c53-9a54-0d9a1a2b3c4d',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  orderIds!: string[];
}

export class WorkshopPickShortagesResponseDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description:
      'Subset of the requested orders with at least one line in Fehlmenge at the active site.',
  })
  shortageOrderIds!: string[];
}

export class WorkshopStagedBoxDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  toteCode!: string;

  @ApiProperty()
  toteName!: string;

  @ApiProperty({ type: String, nullable: true })
  mechanicName!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Last booking of parts into the box.',
  })
  stagedAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  stagedByName!: string | null;

  @ApiProperty({ description: 'Standing for more than two days.' })
  overdue!: boolean;
}

export class WorkshopStagedBoxesResponseDto {
  @ApiProperty({ type: [WorkshopStagedBoxDto] })
  data!: WorkshopStagedBoxDto[];
}

export class WorkshopStagingToteDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  occupiedByOrderNumber!: string | null;
}

export class WorkshopStagingTotesResponseDto {
  @ApiProperty({ type: () => [WorkshopStagingToteDto] })
  totes!: WorkshopStagingToteDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  suggestedLocationId!: string | null;
}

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

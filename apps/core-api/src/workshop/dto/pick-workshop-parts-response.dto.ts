import { ApiProperty } from '@nestjs/swagger';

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
    type: () => WorkshopPickAvailabilityLocationDto,
    nullable: true,
    description:
      'Source bin: the reservation bin, else the bin with the most free stock. Null without stock.',
  })
  location!: WorkshopPickAvailabilityLocationDto | null;
}

export class WorkshopPickAvailabilityResponseDto {
  @ApiProperty({ type: () => [WorkshopPickAvailabilityLineDto] })
  lines!: WorkshopPickAvailabilityLineDto[];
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

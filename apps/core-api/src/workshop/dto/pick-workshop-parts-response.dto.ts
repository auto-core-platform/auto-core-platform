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

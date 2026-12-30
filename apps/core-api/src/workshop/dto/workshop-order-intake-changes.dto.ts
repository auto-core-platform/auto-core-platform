import { ApiProperty } from '@nestjs/swagger';

export class WorkshopOrderIntakeChangeDto {
  @ApiProperty({
    enum: [
      'callbackPhone',
      'approvalLimitCents',
      'odometer',
      'fuelLevel',
      'keyTag',
      'customer',
      'vehicle',
    ],
  })
  field!:
    | 'callbackPhone'
    | 'approvalLimitCents'
    | 'odometer'
    | 'fuelLevel'
    | 'keyTag'
    | 'customer'
    | 'vehicle';

  @ApiProperty({ type: String, nullable: true })
  before!: string | null;

  @ApiProperty({ type: String, nullable: true })
  after!: string | null;
}

export class WorkshopOrderIntakeChangeEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  occurredAt!: string;

  @ApiProperty({ type: String, nullable: true })
  actorName!: string | null;

  @ApiProperty({ type: [WorkshopOrderIntakeChangeDto] })
  changes!: WorkshopOrderIntakeChangeDto[];
}

export class WorkshopOrderIntakeChangesResponseDto {
  @ApiProperty({ type: [WorkshopOrderIntakeChangeEntryDto] })
  data!: WorkshopOrderIntakeChangeEntryDto[];
}

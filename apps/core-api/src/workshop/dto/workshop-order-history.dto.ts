import { ApiProperty } from '@nestjs/swagger';

export const WORKSHOP_ORDER_HISTORY_FIELDS = [
  'status',
  'appointmentStart',
  'appointmentEnd',
  'pickupTime',
  'mechanic',
  'serviceAdvisor',
  'reportedIssue',
  'handover',
  'repairOrderWaiver',
] as const;

export type WorkshopOrderHistoryField =
  (typeof WORKSHOP_ORDER_HISTORY_FIELDS)[number];

export class WorkshopOrderHistoryChangeDto {
  @ApiProperty({ enum: WORKSHOP_ORDER_HISTORY_FIELDS })
  field!: WorkshopOrderHistoryField;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Status code, ISO time, employee name or text. Null: no value. Empty: an employee whose record no longer exists.',
  })
  before!: string | null;

  @ApiProperty({ type: String, nullable: true })
  after!: string | null;
}

export class WorkshopOrderHistoryEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  occurredAt!: string;

  @ApiProperty({ enum: ['CREATED', 'CHANGED'] })
  kind!: 'CREATED' | 'CHANGED';

  @ApiProperty({ type: String, nullable: true })
  actorName!: string | null;

  @ApiProperty({
    description: 'True for a change no person made (job or public link).',
  })
  bySystem!: boolean;

  @ApiProperty({ type: [WorkshopOrderHistoryChangeDto] })
  changes!: WorkshopOrderHistoryChangeDto[];
}

export class WorkshopOrderHistoryResponseDto {
  @ApiProperty({ type: [WorkshopOrderHistoryEntryDto] })
  data!: WorkshopOrderHistoryEntryDto[];
}

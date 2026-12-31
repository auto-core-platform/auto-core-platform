import { ApiProperty } from '@nestjs/swagger';
import { AgentProposalStatus } from '@prisma/client';

export class WorkshopMechanicFindingMediaDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  mime_type!: string;

  @ApiProperty({ type: String, nullable: true })
  caption!: string | null;

  @ApiProperty({
    description:
      'Short-lived signed URL for the advisor to open the bay photo or video.',
  })
  read_url!: string;
}

export class WorkshopMechanicFindingLineItemDto {
  @ApiProperty({ enum: ['PART', 'LABOR'] })
  type!: 'PART' | 'LABOR';

  @ApiProperty()
  item_no!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ type: 'integer', description: 'Net unit price in cents.' })
  unit_price_cents!: number;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  labor_operation_id!: string | null;
}

export class WorkshopMechanicFindingDto {
  @ApiProperty({ format: 'uuid' })
  proposal_id!: string;

  @ApiProperty({ format: 'uuid' })
  trace_id!: string;

  @ApiProperty({ enum: AgentProposalStatus })
  status!: AgentProposalStatus;

  @ApiProperty({ format: 'uuid' })
  workshop_task_id!: string;

  @ApiProperty()
  finding_text!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the mechanic who sent the finding.',
  })
  mechanic_name!: string | null;

  @ApiProperty({ type: [WorkshopMechanicFindingMediaDto] })
  media!: WorkshopMechanicFindingMediaDto[];

  @ApiProperty({ type: String, nullable: true })
  summary!: string | null;

  @ApiProperty({
    type: [WorkshopMechanicFindingLineItemDto],
    description:
      'Lines the mechanic proposed with the finding. Approving the proposal does not add them to the task.',
  })
  proposed_line_items!: WorkshopMechanicFindingLineItemDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Task that accepting a finding without proposed lines created; null once it is deleted.',
  })
  created_task_id!: string | null;

  @ApiProperty({ type: String })
  created_at!: string;
}

/** One photo or video a mechanic uploaded for a task of the order, sent as a finding or not. */
export class WorkshopJobMediaDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  workshop_task_id!: string;

  @ApiProperty()
  mime_type!: string;

  @ApiProperty({ type: String, nullable: true })
  caption!: string | null;

  @ApiProperty({ description: 'Short-lived signed URL; empty if unavailable.' })
  read_url!: string;

  @ApiProperty({ description: 'Carried by a finding that was not rejected.' })
  sent_as_finding!: boolean;
}

export class WorkshopMechanicFindingListResponseDto {
  @ApiProperty({ type: [WorkshopMechanicFindingDto] })
  data!: WorkshopMechanicFindingDto[];

  @ApiProperty({ type: [WorkshopJobMediaDto] })
  job_media!: WorkshopJobMediaDto[];
}

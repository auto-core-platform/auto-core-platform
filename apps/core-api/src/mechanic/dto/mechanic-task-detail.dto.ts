import { ApiProperty } from '@nestjs/swagger';
import {
  WorkshopOrderPriority,
  AgentProposalStatus,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { MechanicLastPauseDto } from './mechanic-last-pause.dto.js';
import { SiteNameProperty } from './mechanic-queue-item.dto.js';

export class MechanicTaskVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  vin?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;
}

export class MechanicTaskBayDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class MechanicTaskLineItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: WorkshopLineItemType })
  type!: WorkshopLineItemType;

  @ApiProperty({ type: String, required: false, nullable: true })
  itemNo?: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      "The mechanic's own request text when it differs from the linked article name.",
  })
  requestedText?: string | null;

  @ApiProperty()
  qty!: number;

  @ApiProperty({
    required: false,
    description: 'Planned hours of a labor line (AUT-4352).',
  })
  plannedHours?: number;

  @ApiProperty({
    enum: WorkshopPartLineExecutionStatus,
    required: false,
    nullable: true,
  })
  partExecutionStatus?: WorkshopPartLineExecutionStatus | null;

  @ApiProperty({
    description:
      'True while this part line is not yet issued and blocks completing the task.',
  })
  blocksCompletion!: boolean;

  @ApiProperty({
    required: false,
    description: 'Unit of the linked catalog item.',
  })
  unit?: string;

  @ApiProperty({
    required: false,
    description: 'Quantity lying ready in the job tote, when above zero.',
  })
  stagedQty?: number;

  @ApiProperty({
    required: false,
    description: 'Quantity already issued, when above zero.',
  })
  consumedQty?: number;
}

export class MechanicLatestFindingDto {
  @ApiProperty({ format: 'uuid' })
  proposalId!: string;

  @ApiProperty({ enum: AgentProposalStatus })
  status!: AgentProposalStatus;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ description: 'Trimmed finding text that was sent.' })
  text!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The advisor's rejection reason; null unless REJECTED.",
  })
  reason!: string | null;

  @ApiProperty({
    description:
      'True once work added after the finding is in an approved estimate.',
  })
  customerApproved!: boolean;
}

export class MechanicRunningTaskDto {
  @ApiProperty()
  taskId!: string;

  @ApiProperty()
  taskTitle!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: Date;
}

export class MechanicTaskDetailDto {
  @ApiProperty()
  taskId!: string;

  @ApiProperty()
  taskTitle!: string;

  @ApiProperty({ enum: WorkshopTaskStatus })
  taskStatus!: WorkshopTaskStatus;

  @ApiProperty({
    description:
      'Whether the signed-in mechanic has an open LaborEntry (ended_at IS NULL) on this task.',
  })
  hasOpenLaborEntry!: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      "Start time (ISO) of the signed-in mechanic's open LaborEntry on this task, if any.",
  })
  laborStartedAt?: string | null;

  @ApiProperty({
    description:
      'Whole minutes booked on this task across all labor entries, including the running one up to response time. No prices or costs.',
  })
  laborMinutesTotal!: number;

  @ApiProperty({
    type: () => MechanicRunningTaskDto,
    required: false,
    nullable: true,
    description:
      'Another task the signed-in mechanic is currently clocked in on (open LaborEntry); null when none.',
  })
  runningTask?: MechanicRunningTaskDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  mechanicNotes?: string | null;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @SiteNameProperty()
  siteName?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reportedComplaint?: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Note from the office to the workshop.',
  })
  workshopNote!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({
    enum: WorkshopOrderPriority,
    required: false,
    nullable: true,
    description: 'Order priority set by the office; null when not set.',
  })
  priority?: WorkshopOrderPriority | null;

  @ApiProperty({ type: () => MechanicTaskVehicleDto })
  vehicle!: MechanicTaskVehicleDto;

  @ApiProperty({
    type: () => MechanicTaskBayDto,
    required: false,
    nullable: true,
  })
  bay?: MechanicTaskBayDto | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Code of the staging tote that holds the order parts (Teileausgabe), when picked.',
  })
  stagingToteCode?: string | null;

  @ApiProperty()
  sequence!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  scheduledDate?: string | null;

  @ApiProperty({
    description:
      'True while open part lines or reservations block completing the task (same gate as the complete endpoint).',
  })
  blockedByParts!: boolean;

  @ApiProperty({
    required: false,
    description:
      'True when the task carries the §57a preparation checklist (independent of the task title). Completion needs a verdict on every point.',
  })
  hasPickerlChecklist?: boolean;

  @ApiProperty({
    required: false,
    description:
      'True for a §57a task (flag, not title); without a checklist the page offers to add it.',
  })
  isPickerlTask?: boolean;

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'Ids of the task media (of any uploader) that no finding carries yet.',
  })
  mediaIds?: string[];

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'Ids of the task media that an earlier finding of this task already carries.',
  })
  sentMediaIds?: string[];

  @ApiProperty({ type: [MechanicTaskLineItemDto] })
  lineItems!: MechanicTaskLineItemDto[];

  @ApiProperty({
    type: () => MechanicLatestFindingDto,
    required: false,
    nullable: true,
    description:
      'Latest finding sent to the advisor for this task (any status), or null.',
  })
  latestFinding?: MechanicLatestFindingDto | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({
    type: () => MechanicLastPauseDto,
    required: false,
    nullable: true,
    description:
      'Latest interruption of a started task nobody is clocked in on; null otherwise.',
  })
  lastPause?: MechanicLastPauseDto | null;

  @ApiProperty()
  updatedAt!: Date;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CustomerType,
  EmployeeRole,
  LaborPauseReason,
  LeaveDayPart,
  WorkshopLineItemType,
  WorkshopOrderPriority,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import {
  WORKSHOP_ORDER_ESTIMATE_STATES,
  type WorkshopOrderEstimateState,
} from '../workshop-order-estimate-state.js';

import { BoardPresenceStatus } from '../workshop-board-presence.helpers.js';
import {
  BOARD_NEXT_STEP_BLOCKS,
  BOARD_NEXT_STEP_KINDS,
  type BoardNextStep,
} from '../workshop-board-next-step.helpers.js';

// ─── Resources Endpoint DTOs ─────────────────────────────────────────────────

export class WorkshopMechanicDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: EmployeeRole })
  role!: EmployeeRole;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ enum: BoardPresenceStatus, enumName: 'BoardPresenceStatus' })
  presenceStatus!: BoardPresenceStatus;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  presentSince!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  leaveUntil!: string | null;

  @ApiProperty({
    enum: LeaveDayPart,
    enumName: 'LeaveDayPart',
    nullable: true,
    required: false,
  })
  leaveDayPart?: LeaveDayPart | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    example: 7.7,
    description:
      "Net working hours of the board day (default today) from the mechanic's schedule; 0 on a day off, null without a usable schedule.",
  })
  targetHoursOnDay?: number | null;
}

export class WorkshopBayDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;
}

export class WorkshopResourcesResponseDto {
  @ApiProperty({ type: [WorkshopMechanicDto] })
  mechanics!: WorkshopMechanicDto[];

  @ApiProperty({ type: [WorkshopBayDto] })
  bays!: WorkshopBayDto[];
}

// ─── Board Active Endpoint DTOs ───────────────────────────────────────────────

export enum PartsStatus {
  READY = 'READY',
  SHORTAGE = 'SHORTAGE',
  WAITING = 'WAITING',
  NO_PARTS = 'NO_PARTS',
}

export class BoardLineItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: WorkshopLineItemType })
  type!: WorkshopLineItemType;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty()
  unitPrice!: number;

  @ApiProperty({
    type: Number,
    required: false,
    description: 'Line discount in percent (AUT-4354); absent without one.',
  })
  lineDiscountPercent?: number;

  @ApiPropertyOptional({ type: Number })
  lineDiscountAmount?: number;

  @ApiProperty({
    enum: WorkshopPartLineExecutionStatus,
    required: false,
    nullable: true,
  })
  partExecutionStatus?: WorkshopPartLineExecutionStatus | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  catalogItemId?: string | null;
}

export class BoardTaskDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ enum: WorkshopTaskStatus })
  status!: WorkshopTaskStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Own mechanic of the task; it takes precedence over the order mechanic.',
  })
  mechanicId!: string | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    required: false,
    description:
      'Start of the open labor entry; null when nobody is clocked in.',
  })
  runningSince?: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Name of the mechanic with the open labor entry.',
  })
  runningMechanicName?: string | null;

  @ApiProperty({
    enum: LaborPauseReason,
    nullable: true,
    required: false,
    description:
      'Reason of the latest pause while the task is paused or waiting.',
  })
  pauseReason?: LaborPauseReason | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Short note the mechanic gave for an OTHER pause.',
  })
  pauseNote?: string | null;

  @ApiProperty({ type: [BoardLineItemDto] })
  lineItems!: BoardLineItemDto[];
}

export class BoardCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: CustomerType })
  type!: CustomerType;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ type: String, nullable: true, required: false })
  companyName?: string | null;
}

export class BoardVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, nullable: true, required: false })
  plate?: string | null;
}

export class BoardMechanicHoursDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Null: the order's mechanic.",
  })
  mechanicId!: string | null;

  @ApiProperty({ example: 2.5 })
  hours!: number;
}

export class BoardNextStepDto {
  @ApiProperty({ enum: BOARD_NEXT_STEP_KINDS })
  kind!: BoardNextStep['kind'];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The last open task; checking it off finishes the order.',
  })
  taskId!: string | null;

  @ApiProperty({ enum: BOARD_NEXT_STEP_BLOCKS, nullable: true })
  blockedReason!: BoardNextStep['blockedReason'];

  @ApiProperty()
  openTaskCount!: number;
}

export class BoardOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty({
    enum: WorkshopOrderPurpose,
    required: false,
    description: 'STOCK_PREP: internal preparation of an own car (AUT-3741).',
  })
  purpose?: WorkshopOrderPurpose;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Concern reported at intake (AUT-3741).',
  })
  reportedIssue?: string | null;

  @ApiProperty({
    required: false,
    description: 'A task or line is paid by the warranty (AUT-3741).',
  })
  isWarranty?: boolean;

  @ApiProperty({
    type: () => BoardCustomerDto,
    required: false,
    nullable: true,
  })
  customer?: BoardCustomerDto | null;

  @ApiProperty({ type: () => BoardVehicleDto })
  vehicle!: BoardVehicleDto;

  @ApiProperty({ type: String, nullable: true, required: false })
  mechanicId?: string | null;

  @ApiProperty({
    required: false,
    description:
      'The mechanic has another appointment at the same time (AUT-3754).',
  })
  mechanicOverlap?: boolean;

  @ApiProperty({ type: String, nullable: true, required: false })
  bayId?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  stagingLocationId?: string | null;

  @ApiProperty({ enum: PartsStatus })
  partsStatus!: PartsStatus;

  /** Part lines behind WAITING (not picked yet) or SHORTAGE (stock below quantity). */
  @ApiProperty({ type: [String], required: false })
  partsAffectedLineItemIds?: string[];

  @ApiProperty({
    enum: WORKSHOP_ORDER_ESTIMATE_STATES,
    nullable: true,
    required: false,
    description: 'KVA state of the newest estimate version (AUT-1927).',
  })
  estimateState?: WorkshopOrderEstimateState | null;

  @ApiProperty({
    required: false,
    example: 2.5,
    description:
      'Sum of the LABOR hours of all tasks, counted like the capacity grid.',
  })
  plannedLaborHours?: number;

  @ApiProperty({
    type: () => BoardNextStepDto,
    nullable: true,
    required: false,
    description: 'The status step the board offers (AUT-3757).',
  })
  nextStep?: BoardNextStepDto | null;

  @ApiProperty({
    required: false,
    example: 1.5,
    description:
      "Open LABOR hours (tasks not DONE) that fall on the board day, by the capacity grid's day rule (later orders 0, multi-day orders their share, overdue orders carried over).",
  })
  plannedLaborHoursOnDay?: number;

  @ApiProperty({
    required: false,
    type: [BoardMechanicHoursDto],
    description: 'plannedLaborHoursOnDay split by the mechanic of each task.',
  })
  mechanicHoursOnDay?: BoardMechanicHoursDto[];

  @ApiProperty({ type: [BoardTaskDto] })
  tasks!: BoardTaskDto[];

  @ApiProperty({ type: Date, nullable: true, required: false })
  scheduledStartAt?: Date | null;

  @ApiProperty({ type: Date, nullable: true, required: false })
  scheduledEndAt?: Date | null;

  @ApiProperty({
    required: false,
    description:
      'The customer has the car; the order is not on the yard (AUT-4621).',
  })
  carWithCustomer?: boolean;

  @ApiProperty({
    type: Date,
    nullable: true,
    required: false,
    description: 'Pickup time promised to the customer (AUT-3739).',
  })
  pickupPromisedAt?: Date | null;

  @ApiProperty({
    enum: WorkshopOrderPriority,
    required: false,
    nullable: true,
    description:
      'Order priority set by the office (AUT-3740); null when unset.',
  })
  priority?: WorkshopOrderPriority | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export enum BoardInvoiceState {
  NONE = 'NONE',
  DRAFT = 'DRAFT',
  OPEN = 'OPEN',
  WRITTEN_OFF = 'WRITTEN_OFF',
  PAID = 'PAID',
}

export class BoardCompletedOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({
    type: () => BoardCustomerDto,
    required: false,
    nullable: true,
  })
  customer?: BoardCustomerDto | null;

  @ApiProperty({ type: () => BoardVehicleDto })
  vehicle!: BoardVehicleDto;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty({ enum: BoardInvoiceState, enumName: 'BoardInvoiceState' })
  invoiceState!: BoardInvoiceState;

  @ApiProperty({
    type: Date,
    description: 'Last order update, used as the completion time.',
  })
  completedAt!: Date;

  @ApiProperty({
    type: Date,
    nullable: true,
    required: false,
    description: 'Pickup time promised to the customer (AUT-3739).',
  })
  pickupPromisedAt?: Date | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description:
      'When the customer was last told that the car is ready (AUT-3756); null while not informed.',
  })
  informedAt!: Date | null;
}

export class BoardActiveResponseDto {
  @ApiProperty({ type: [BoardOrderDto] })
  data!: BoardOrderDto[];

  @ApiProperty({
    type: [BoardCompletedOrderDto],
    description:
      'Finished orders not handed over yet (ready for pickup); not assignable.',
  })
  completed!: BoardCompletedOrderDto[];
}

import { ApiProperty } from '@nestjs/swagger';
import {
  WorkshopOrderPriority,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { MechanicLastPauseDto } from './mechanic-last-pause.dto.js';

export const SiteNameProperty = (): PropertyDecorator =>
  ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Name of the order site; null when the mechanic has only one site.',
  });

export class MechanicVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;
}

export class MechanicBayDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class MechanicPartLineDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  qty!: number;

  @ApiProperty({
    enum: WorkshopPartLineExecutionStatus,
    required: false,
    nullable: true,
  })
  partExecutionStatus?: WorkshopPartLineExecutionStatus | null;

  @ApiProperty({
    description:
      'True while this part line blocks completing the task (same rule as the task detail).',
  })
  blocksCompletion!: boolean;
}

export class MechanicQueueItemDto {
  @ApiProperty()
  taskId!: string;

  @ApiProperty()
  taskTitle!: string;

  @ApiProperty({ enum: WorkshopTaskStatus })
  taskStatus!: WorkshopTaskStatus;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @SiteNameProperty()
  siteName?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reportedComplaint?: string | null;

  @ApiProperty({ description: 'The office left a note for the workshop.' })
  hasWorkshopNote!: boolean;

  @ApiProperty({ type: () => MechanicVehicleDto })
  vehicle!: MechanicVehicleDto;

  @ApiProperty({ type: () => MechanicBayDto, required: false, nullable: true })
  bay?: MechanicBayDto | null;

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
    type: String,
    required: false,
    nullable: true,
    description: 'Order appointment start (ISO instant). No customer data.',
  })
  orderScheduledStartAt?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Order appointment end (ISO instant).',
  })
  orderScheduledEndAt?: string | null;

  @ApiProperty({
    enum: WorkshopOrderPriority,
    required: false,
    nullable: true,
    description: 'Order priority set by the office; null when not set.',
  })
  priority?: WorkshopOrderPriority | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Pickup time promised to the customer (ISO instant). No customer data.',
  })
  pickupPromisedAt?: string | null;

  @ApiProperty({
    description: 'True when the requesting mechanic has an open labor entry.',
  })
  hasOpenLaborEntry!: boolean;

  @ApiProperty({ type: Date, required: false, nullable: true })
  laborStartedAt?: Date | null;

  @ApiProperty({ type: [MechanicPartLineDto] })
  partLines!: MechanicPartLineDto[];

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

  @ApiProperty({
    required: false,
    description: 'True once the advisor answered the newest finding.',
  })
  findingAnswered?: boolean;
}

export class MechanicPlannedOrderDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ type: () => MechanicVehicleDto })
  vehicle!: MechanicVehicleDto;

  @ApiProperty({ type: () => MechanicBayDto, required: false, nullable: true })
  bay?: MechanicBayDto | null;

  @ApiProperty({ description: 'Planned calendar day (YYYY-MM-DD).' })
  day!: string;

  @ApiProperty()
  isToday!: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Appointment start (ISO instant).',
  })
  startAt?: string | null;

  @ApiProperty({ description: 'False while the order is still SCHEDULED.' })
  carArrived!: boolean;

  @ApiProperty({ type: [String] })
  taskTitles!: string[];
}

export class MechanicDoneTaskDto {
  @ApiProperty()
  taskId!: string;

  @ApiProperty()
  taskTitle!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ type: () => MechanicVehicleDto })
  vehicle!: MechanicVehicleDto;

  @ApiProperty({
    description: 'Minutes the requesting mechanic booked on the task.',
  })
  bookedMinutes!: number;
}

export class MechanicQueueResponseDto {
  @ApiProperty({ type: [MechanicQueueItemDto] })
  data!: MechanicQueueItemDto[];

  @ApiProperty({
    type: [MechanicPlannedOrderDto],
    description:
      'Own orders for today and the next working day that are not in the queue.',
  })
  planned!: MechanicPlannedOrderDto[];

  @ApiProperty({ type: [MechanicDoneTaskDto] })
  doneToday!: MechanicDoneTaskDto[];
}

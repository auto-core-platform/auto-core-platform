import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BayKind, LeaveDayPart } from '@prisma/client';
import { IsOptional, IsUUID, Matches } from 'class-validator';

export type WorkshopCapacityOrderStatus =
  'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED';
const WORKSHOP_CAPACITY_ORDER_STATUSES: WorkshopCapacityOrderStatus[] = [
  'SCHEDULED',
  'INTAKE',
  'IN_PROGRESS',
  'COMPLETED',
  'INVOICED',
];

export type WorkshopCapacityOccupancyKind =
  'BOOKING' | 'UNSCHEDULED_ON_FLOOR' | 'ONLINE_HOLD';

export type WorkshopCapacityHoursSource = 'POSITIONS' | 'APPOINTMENT';
const WORKSHOP_CAPACITY_HOURS_SOURCES = ['POSITIONS', 'APPOINTMENT'];

export class WorkshopCapacityQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-10-12',
    description:
      'Any date in the wanted week; the server snaps it to that ISO week Monday. Defaults to the week containing today in the site timezone.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'weekStart must be YYYY-MM-DD' })
  weekStart?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'View filter: show this site instead of the active site. The caller needs an active membership of the site (403 otherwise). The stored active site is never changed.',
  })
  @IsOptional()
  @IsUUID()
  siteId?: string;
}

export class WorkshopCapacityOrderDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: WORKSHOP_CAPACITY_ORDER_STATUSES })
  status!: WorkshopCapacityOrderStatus;

  @ApiProperty({
    enum: ['BOOKING', 'UNSCHEDULED_ON_FLOOR', 'ONLINE_HOLD'],
    description:
      'ONLINE_HOLD: a verified online request holds the bay (orderId is the request id, orderNumber empty).',
  })
  occupancyKind!: WorkshopCapacityOccupancyKind;

  @ApiPropertyOptional({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'VW Golf' })
  vehicleLabel!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customerName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  mechanicName!: string | null;

  @ApiProperty({ type: [String], description: 'Task titles of the order.' })
  taskTitles!: string[];

  @ApiProperty({
    example: 2.5,
    description: "This day's share of the order's LABOR hours.",
  })
  plannedLaborHours!: number;

  @ApiProperty({
    enum: WORKSHOP_CAPACITY_HOURS_SOURCES,
    example: 'POSITIONS',
    description:
      'POSITIONS: hours from LABOR line items. APPOINTMENT: order has no positions, the appointment window counts.',
  })
  plannedHoursSource!: WorkshopCapacityHoursSource;

  @ApiProperty({
    example: 2,
    description: '1-based position among the days the order occupies.',
  })
  dayIndex!: number;

  @ApiProperty({
    example: 3,
    description: 'Days the order occupies; hours are spread over them.',
  })
  dayCount!: number;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  scheduledStartAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledEndAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'From here until `blocksUntil` the booking check refuses other orders on this bay; null when the order blocks nothing (finished).',
  })
  blocksFrom!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  blocksUntil!: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Site-local planned day when this still-active order is shown on today because its planned day has passed (overdue or still on the floor).',
  })
  carriedOverFrom!: string | null;

  @ApiPropertyOptional({
    description:
      'True while a moved appointment has not been told to the customer; absent otherwise.',
  })
  customerNotInformed?: boolean;
}

export class WorkshopCapacityAbsentMechanicDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: LeaveDayPart, enumName: 'LeaveDayPart' })
  dayPart!: LeaveDayPart;
}

export class WorkshopCapacityPendingLeaveDto {
  @ApiProperty({ example: 1, description: 'Open requests that cost hours.' })
  count!: number;

  @ApiProperty({
    example: 8.5,
    description: 'Hours approval would take from availableHours.',
  })
  hours!: number;
}

export class WorkshopCapacityDayDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-10-12' })
  date!: string;

  @ApiProperty()
  isClosed!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, example: '07:30' })
  openTime!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '17:00' })
  closeTime!: string | null;

  @ApiProperty({ example: 9.5 })
  capacityHours!: number;

  @ApiProperty({
    example: 6.5,
    description:
      'Planned hours of all open and finished orders that day, including orders without a bay. Cancelled orders do not count.',
  })
  bookedHours!: number;

  @ApiProperty({
    example: 28.5,
    description:
      'Site-wide available hours that day: net hours of the present mechanics (work schedule minus break and leave), capped by the open window times the active bays. Without any mechanic the open window times the active bays.',
  })
  availableHours!: number;

  @ApiProperty({
    example: 22,
    description:
      'Site-wide free hours: available minus booked, never below 0. Today only the time from now (site timezone) is free.',
  })
  freeHours!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 22.8,
    description:
      'Booked / available in percent (one decimal). Null when nothing is available.',
  })
  utilizationPercent!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  holidayName!: string | null;

  @ApiProperty({
    description:
      'True on an open day when planned hours exceed the available hours, also when nothing is available (no mechanic works) and utilizationPercent is null.',
  })
  isOverbooked!: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3,
    description:
      'Mechanics of the site that day. Null when the site has no mechanics (availability then follows the bays).',
  })
  mechanicCount!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 2,
    description:
      'Mechanics who work that day (scheduled and not on leave). Null without mechanics.',
  })
  presentMechanicCount!: number | null;

  @ApiProperty({
    type: [String],
    description: 'Mechanics on booked leave that day.',
  })
  absentMechanicNames!: string[];

  @ApiPropertyOptional({
    type: [WorkshopCapacityAbsentMechanicDto],
    description: 'Mechanics on booked leave that day with their day part.',
  })
  absentMechanics?: WorkshopCapacityAbsentMechanicDto[];

  @ApiPropertyOptional({
    type: () => WorkshopCapacityPendingLeaveDto,
    nullable: true,
    description:
      'Leave requests awaiting a decision; availableHours still counts these mechanics in full. No names.',
  })
  pendingLeave?: WorkshopCapacityPendingLeaveDto | null;
}

export class WorkshopCapacityTotalsDto {
  @ApiProperty({ example: 171 })
  availableHours!: number;

  @ApiProperty({ example: 48.5 })
  bookedHours!: number;

  @ApiProperty({
    example: 122.5,
    description:
      'Free hours from now on: past days and the passed part of today do not count. Never below 0.',
  })
  freeHours!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 28.4,
    description:
      'Week booked / available in percent. Null when nothing is available.',
  })
  utilizationPercent!: number | null;
}

export class WorkshopCapacityCellDto {
  @ApiProperty({ type: String, format: 'date' })
  date!: string;

  @ApiProperty({ example: 9.5 })
  capacityHours!: number;

  @ApiProperty({
    example: 6.5,
    description:
      'Bay cells: hours the bay is occupied (appointment time inside the opening hours). Mechanic and unassigned cells: planned labor hours.',
  })
  bookedHours!: number;

  @ApiProperty({
    example: 3,
    description:
      'Capacity minus booked, never below 0. Today only the time from now (site timezone) is free.',
  })
  freeHours!: number;

  @ApiProperty({
    description:
      'True when labor hours exceed the capacity, on bay cells also when they exceed the appointment time.',
  })
  isOverbooked!: boolean;

  @ApiProperty({
    example: 0,
    description: 'Labor hours that do not fit; 0 when not overbooked.',
  })
  overloadHours!: number;

  @ApiProperty({ type: [WorkshopCapacityOrderDto] })
  orders!: WorkshopCapacityOrderDto[];
}

export class WorkshopCapacityOpenOrdersDto {
  @ApiProperty({ example: 5.4, description: 'Planned hours of these orders.' })
  totalHours!: number;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'On Saturday and Sunday: the first open day whose day and week totals include these hours. Null otherwise.',
  })
  countedOnDate!: string | null;

  @ApiProperty({ type: [WorkshopCapacityOrderDto] })
  orders!: WorkshopCapacityOrderDto[];
}

export class WorkshopCapacityBayDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: BayKind })
  kind!: BayKind;

  @ApiProperty()
  sortOrder!: number;

  /** False for a deactivated bay that still carries scheduled orders. */
  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: [WorkshopCapacityCellDto] })
  days!: WorkshopCapacityCellDto[];
}

export class WorkshopCapacityMechanicCellDto extends WorkshopCapacityCellDto {
  @ApiProperty({
    enum: ['LEAVE'],
    nullable: true,
    description:
      'Why the mechanic is away that day (booked leave); null when present. capacityHours is 0 while away.',
  })
  absence!: 'LEAVE' | null;

  @ApiPropertyOptional({
    enum: LeaveDayPart,
    enumName: 'LeaveDayPart',
    nullable: true,
    description:
      'Part of the day the mechanic is on leave (FULL, MORNING, AFTERNOON); null when present.',
  })
  absenceDayPart?: LeaveDayPart | null;
}

export class WorkshopCapacityMechanicDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [WorkshopCapacityMechanicCellDto] })
  days!: WorkshopCapacityMechanicCellDto[];
}

export class WorkshopCapacityWeekDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({ type: String, format: 'date' })
  today!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Monday of the week.',
  })
  weekStart!: string;

  @ApiProperty({ type: [WorkshopCapacityDayDto] })
  days!: WorkshopCapacityDayDto[];

  @ApiProperty({ type: WorkshopCapacityTotalsDto })
  totals!: WorkshopCapacityTotalsDto;

  @ApiProperty({ type: [WorkshopCapacityBayDto] })
  bays!: WorkshopCapacityBayDto[];

  @ApiProperty({
    type: [WorkshopCapacityCellDto],
    description:
      'Open and finished orders without a bay, one cell per day (no capacity of their own).',
  })
  unassigned!: WorkshopCapacityCellDto[];

  @ApiProperty({
    type: [WorkshopCapacityMechanicDto],
    description:
      'One row per mechanic of the site: hours from the work schedule, leave as absence.',
  })
  mechanics!: WorkshopCapacityMechanicDto[];

  @ApiProperty({
    type: [WorkshopCapacityCellDto],
    description:
      'Open and finished orders without a mechanic, one cell per day (no capacity of their own).',
  })
  unassignedMechanic!: WorkshopCapacityCellDto[];

  @ApiPropertyOptional({
    type: () => WorkshopCapacityOpenOrdersDto,
    nullable: true,
    description:
      'Only for the week after the current one: cars still on the floor or overdue that have no planned day in it.',
  })
  openFromThisWeek?: WorkshopCapacityOpenOrdersDto | null;
}

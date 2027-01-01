import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BayKind,
  LeaveDayPart,
  TyreSeason,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  IsNotEmpty,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';
import { PERSON_IDS_PATTERN } from '../../employee/responsible-employee.js';
import { WorkshopOpeningHourDto } from './workshop-settings.dto.js';

export class PlannerRangeDto {
  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;
}

export class PlannerBayDto {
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
}

export class PlannerHolidayDto {
  @ApiProperty({ example: '2026-10-26' })
  date!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isClosed!: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  openTime!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  closeTime!: string | null;
}

export class PlannerCustomerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  displayName!: string;
}

export class PlannerVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiPropertyOptional()
  plate?: string;
}

export class PlannerEmployeeAwayDto {
  @ApiProperty()
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-08-24' })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-08-26' })
  endOn!: string;

  @ApiProperty()
  leaveId!: string;

  @ApiPropertyOptional({ enum: LeaveDayPart, enumName: 'LeaveDayPart' })
  dayPart?: LeaveDayPart;
}

/** AUT-1895: a verified online request that holds a bay for a time window. */
export class PlannerOnlineRequestDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  bayId!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  start!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  end!: string;
}

export class PlannerTyreSetDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  season!: TyreSeason;

  @ApiPropertyOptional({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  binLabel!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['GOOD', 'RECOMMENDED', 'URGENT'],
  })
  worstStatus!: 'GOOD' | 'RECOMMENDED' | 'URGENT' | null;
}

export class PlannerBookingWarningDto {
  @ApiProperty({ enum: ['MECHANIC_OVERLAP'] })
  type!: 'MECHANIC_OVERLAP';

  @ApiProperty({ description: 'Other order the mechanic is booked on.' })
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  mechanicName!: string;
}

export class PlannerMechanicShareDto {
  @ApiProperty({ nullable: true, type: String })
  mechanicId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  mechanicName!: string | null;

  @ApiProperty({ description: "Fraction of the order's LABOR hours, 0 to 1." })
  share!: number;
}

export class PlannerBayRequirementDto {
  @ApiProperty({ enum: BayKind, enumName: 'BayKind' })
  kind!: BayKind;

  @ApiProperty({ description: 'Appointment type that needs this bay kind.' })
  typeName!: string;
}

export class PlannerBookingDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS';

  @ApiProperty({
    enum: ['BOOKING', 'UNSCHEDULED_ON_FLOOR', 'OVERDUE_ON_FLOOR'],
  })
  occupancyKind!: 'BOOKING' | 'UNSCHEDULED_ON_FLOOR' | 'OVERDUE_ON_FLOOR';

  @ApiPropertyOptional({
    description:
      'Planned end that has passed while the order is still on the floor; set for OVERDUE_ON_FLOOR.',
  })
  overdueSince?: string;

  @ApiPropertyOptional({
    description:
      "Stored planned start of an OVERDUE_ON_FLOOR order (the card start may be today's opening); extending the end must send this start.",
  })
  plannedStartAt?: string;

  @ApiProperty()
  bayId!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  mechanicId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  mechanicName!: string | null;

  @ApiPropertyOptional({
    type: [PlannerMechanicShareDto],
    description:
      'Hours split by task mechanic (else the order mechanic); only when a task belongs to someone else.',
  })
  mechanicShares?: PlannerMechanicShareDto[];

  @ApiProperty()
  scheduledStartAt!: string;

  @ApiProperty()
  scheduledEndAt!: string;

  @ApiPropertyOptional({
    description:
      'When the customer brings the car; absent when that is the start of the work (AUT-4622).',
  })
  bringAt?: string;

  @ApiPropertyOptional({ description: 'The bring time was typed by hand.' })
  bringAtManual?: boolean;

  @ApiPropertyOptional({ description: 'The customer waits (AUT-4622).' })
  customerWaits?: boolean;

  @ApiPropertyOptional({ description: 'Key drop (AUT-4622).' })
  keyDrop?: boolean;

  @ApiPropertyOptional({
    description:
      'Pickup time promised to the customer; absent when none was promised.',
  })
  pickupPromisedAt?: string;

  @ApiPropertyOptional({ type: PlannerCustomerDto, nullable: true })
  customer!: PlannerCustomerDto | null;

  @ApiProperty({ type: PlannerVehicleDto })
  vehicle!: PlannerVehicleDto;

  @ApiPropertyOptional({
    description:
      'True while the appointment moved and the advisor has not yet decided how the customer is told (AUT-2078); absent otherwise.',
  })
  customerNotInformed?: boolean;

  @ApiPropertyOptional({
    description:
      'True while the customer has the car although the order stays open (AUT-4621); absent otherwise.',
  })
  carWithCustomer?: boolean;

  @ApiPropertyOptional({
    type: String,
    description:
      'Reason for the visit as reported on the order; absent when empty.',
  })
  reportedIssue?: string;

  @ApiPropertyOptional({ description: 'A loaner car is booked for the order.' })
  loanerCar?: boolean;

  @ApiPropertyOptional({
    type: [PlannerBookingWarningDto],
    description:
      'Mechanic booked on another order at the same time; absent without conflict. Only compares bookings returned by this query (same tenant/site, with a bay, within the range; with a bayId filter only that bay; floor occupancy is excluded).',
  })
  warnings?: PlannerBookingWarningDto[];

  @ApiPropertyOptional({
    type: PlannerBayRequirementDto,
    description:
      'Bay kind the appointment type of the order needs (AUT-4141); absent without one.',
  })
  bayRequirement?: PlannerBayRequirementDto;

  @ApiPropertyOptional({
    type: [PlannerTyreSetDto],
    description: 'Stored tyre sets of the vehicle; only with tyre.set.read.',
  })
  tyreSets?: PlannerTyreSetDto[];
}

export class PlannerUnassignedOrderDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] })
  status!: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS';

  @ApiPropertyOptional({ nullable: true, type: String })
  mechanicId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  mechanicName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  scheduledStartAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  scheduledEndAt!: string | null;

  @ApiPropertyOptional({
    description:
      'When the customer brings the car; absent when that is the start of the work (AUT-4622).',
  })
  bringAt?: string;

  @ApiPropertyOptional({ type: PlannerCustomerDto, nullable: true })
  customer!: PlannerCustomerDto | null;

  @ApiPropertyOptional({ type: PlannerVehicleDto, nullable: true })
  vehicle!: PlannerVehicleDto | null;

  @ApiPropertyOptional({
    description:
      'True while the customer has the car although the order stays open (AUT-4621); absent otherwise.',
  })
  carWithCustomer?: boolean;

  @ApiPropertyOptional({ type: String })
  reportedIssue?: string;

  @ApiPropertyOptional({ description: 'A loaner car is booked for the order.' })
  loanerCar?: boolean;

  @ApiPropertyOptional({
    type: String,
    description: 'Pickup time promised to the customer; absent when none.',
  })
  pickupPromisedAt?: string;
}

export class PlannerMechanicDayDto {
  @ApiProperty()
  mechanicId!: string;

  @ApiProperty({ description: 'Site-local date (YYYY-MM-DD).' })
  date!: string;

  @ApiProperty({
    description: 'Free minutes, the same figure as on the capacity grid.',
  })
  freeMinutes!: number;

  @ApiProperty({ description: 'Orders counted against that day.' })
  orderCount!: number;
}

export class PlannerGridResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty()
  slotMinutes!: number;

  @ApiProperty({ type: PlannerRangeDto })
  range!: PlannerRangeDto;

  @ApiProperty({ type: [PlannerBayDto] })
  bays!: PlannerBayDto[];

  @ApiProperty({ type: [WorkshopOpeningHourDto] })
  openings!: WorkshopOpeningHourDto[];

  @ApiProperty({ type: [PlannerHolidayDto] })
  holidays!: PlannerHolidayDto[];

  @ApiProperty({ type: [PlannerEmployeeAwayDto] })
  employeesAway!: PlannerEmployeeAwayDto[];

  @ApiProperty({ type: [PlannerBookingDto] })
  bookings!: PlannerBookingDto[];

  @ApiProperty({
    type: [PlannerMechanicDayDto],
    description:
      'Per mechanic of the site and local date of the range, independent of the bay filter.',
  })
  mechanicDays!: PlannerMechanicDayDto[];

  @ApiProperty({ type: [PlannerOnlineRequestDto] })
  onlineRequests!: PlannerOnlineRequestDto[];

  @ApiProperty({
    type: [PlannerUnassignedOrderDto],
    description:
      'Active orders of the site without a bay (not yet planned): slot in range or no slot. Empty when the query narrows to one bay. Limited to the first 20; see unassignedTotal.',
  })
  unassignedOrders!: PlannerUnassignedOrderDto[];

  @ApiProperty({
    description: 'Number of all matching unassigned orders (not limited).',
  })
  unassignedTotal!: number;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Orders of `bookings` that match serviceAdvisorIds (AUT-4906); absent without that filter.',
  })
  serviceAdvisorOrderIds?: string[];
}

export class PlannerQueryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  from!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  to!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bayId?: string;
}

export class PlannerGridQueryDto extends PlannerQueryDto {
  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'Day list (AUT-4145): unassignedOrders holds every order without a bay that has a slot in the range, without the limit; orders without a start are left out.',
  })
  @IsOptional()
  @IsIn(['true'])
  allDatedUnassigned?: 'true';

  @ApiPropertyOptional({
    description:
      'AUT-4906: comma-separated service advisor ids, `none` or `me`. Narrows the unassigned orders and fills serviceAdvisorOrderIds; bookings stay complete.',
  })
  @IsOptional()
  @Matches(PERSON_IDS_PATTERN)
  serviceAdvisorIds?: string;
}

import { AllowPastStartField } from './allow-past-start.decorator.js';
import { BringTimeFieldsDto } from './bring-time.fields.js';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsString,
  IsNotEmpty,
  IsObject,
  IsInt,
  Min,
  Max,
  IsOptional,
  IsUUID,
  IsEnum,
  IsIn,
  IsISO8601,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CostBearer,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { CreditLimitReasonField } from './workshop-credit-limit.dto.js';

/** Generous: the stored texts these are compared with have no limit of their own. */
const EXPECTED_TEXT_MAX_LENGTH = 100_000;

/** A phone-booked §57a order may omit km/fuel (the real intake records them); a sent value is still validated. */
function isPhoneBookedPickerlWithout(
  dto: CreateWorkshopOrderDto,
  value: number | undefined,
): boolean {
  return (
    dto.createPickerlTask === true &&
    dto.pickerlWithIntake !== true &&
    value === undefined
  );
}

export class CreateWorkshopOrderDto extends BringTimeFieldsDto {
  @ApiPropertyOptional({
    description:
      'Adds the §57a Begutachtung task and the tenant preparation checklist.',
  })
  @IsOptional()
  @IsBoolean()
  createPickerlTask?: boolean;

  @ApiPropertyOptional({
    description:
      'With createPickerlTask: the car is here (intake). Km and fuel stay required, no existing order is returned instead, and no task is added when an open order of the vehicle already has §57a.',
  })
  @IsOptional()
  @IsBoolean()
  pickerlWithIntake?: boolean;

  @ApiPropertyOptional({
    description:
      'Confirms creating a §57a order although one is already open for the vehicle at another site.',
  })
  @IsOptional()
  @IsBoolean()
  confirmPickerlOtherSite?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf(
    (dto: CreateWorkshopOrderDto) =>
      dto.purpose !== WorkshopOrderPurpose.STOCK_PREP,
  )
  @IsUUID()
  @IsNotEmpty()
  customerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'Payer. Omitted: the valid payer of the vehicle, else the customer default bill-to; null: no bill-to.',
  })
  @IsOptional()
  @IsUUID()
  billToCustomerId?: string | null;

  @ApiPropertyOptional({
    enum: CostBearer,
    enumName: 'CostBearer',
    description:
      'Who pays new tasks of the order. Other than CUSTOMER needs split invoicing.',
  })
  @IsOptional()
  @IsEnum(CostBearer)
  defaultCostBearer?: CostBearer;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  vehicleId!: string;

  @ApiPropertyOptional({
    enum: WorkshopOrderPurpose,
    enumName: 'WorkshopOrderPurpose',
  })
  @IsOptional()
  @IsEnum(WorkshopOrderPurpose)
  purpose?: WorkshopOrderPurpose;

  @ApiPropertyOptional({
    enum: [WorkshopOrderStatus.SCHEDULED, WorkshopOrderStatus.INTAKE],
    enumName: 'WorkshopOrderCreateStatus',
  })
  @IsOptional()
  @IsIn([WorkshopOrderStatus.SCHEDULED, WorkshopOrderStatus.INTAKE])
  status?: WorkshopOrderStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bayId?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  mechanicId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledStartAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledEndAt?: string;

  @ApiPropertyOptional({
    description: 'Pickup time promised to the customer (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601()
  pickupPromisedAt?: string;

  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  callbackPhone?: string;

  @ApiPropertyOptional({
    description: 'Extra work up to this amount (cents) needs no callback.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  approvalLimitCents?: number;

  @ApiPropertyOptional()
  @ValidateIf(
    (dto: CreateWorkshopOrderDto) =>
      dto.status !== WorkshopOrderStatus.SCHEDULED &&
      !isPhoneBookedPickerlWithout(dto, dto.odometer) &&
      !(dto.odometerUnreadable === true && dto.odometer === undefined),
  )
  @IsInt()
  @Min(0)
  odometer?: number;

  @ApiPropertyOptional()
  @ValidateIf(
    (dto: CreateWorkshopOrderDto) =>
      dto.status !== WorkshopOrderStatus.SCHEDULED &&
      dto.purpose !== WorkshopOrderPurpose.STOCK_PREP &&
      !isPhoneBookedPickerlWithout(dto, dto.fuelLevel) &&
      !(dto.fuelLevelUnreadable === true && dto.fuelLevel === undefined),
  )
  @IsInt()
  @Min(0)
  @Max(100)
  fuelLevel?: number;

  @ApiPropertyOptional({
    description: 'The odometer cannot be read; no number is then required.',
  })
  @IsOptional()
  @IsBoolean()
  odometerUnreadable?: boolean;

  @ApiPropertyOptional({
    description: 'The fuel level cannot be read; no number is then required.',
  })
  @IsOptional()
  @IsBoolean()
  fuelLevelUnreadable?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Active appointment type of the tenant (scheduled orders only). Adds its task (§57a type: inspection task and checklist).',
  })
  @IsOptional()
  @IsUUID()
  appointmentTypeId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reportedIssue?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional({
    description:
      'Intake take-over only: the reported issue the client prefilled from the appointment. If the appointment carries another text by now, the create answers 409 SCHEDULED_ORDER_TEXT_CHANGED.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(EXPECTED_TEXT_MAX_LENGTH)
  expectedReportedIssue?: string;

  @ApiPropertyOptional({
    description:
      'Intake take-over only: the internal note the client prefilled from the appointment; same check as expectedReportedIssue.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(EXPECTED_TEXT_MAX_LENGTH)
  expectedNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  overrideCustomerBlock?: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  blockOverrideReason?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Intake only: the scheduled order of this vehicle to take over. Without it, only an appointment of today is taken over; any other day answers 409 SCHEDULED_ORDER_DECISION_REQUIRED.',
  })
  @IsOptional()
  @IsUUID()
  scheduledOrderId?: string;

  @ApiPropertyOptional({
    description:
      'Intake only: create a new order and leave the scheduled appointments of the vehicle untouched.',
  })
  @IsOptional()
  @IsBoolean()
  createSeparate?: boolean;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Open orders of the vehicle the user was warned about and confirmed (the `orderId` of a 409 VEHICLE_HAS_ACTIVE_ORDER). Any other open order still blocks the create.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  confirmedOpenOrderIds?: string[];

  @AllowPastStartField()
  allowPastStart?: boolean;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description:
      'AUT-4283: custom field values by key; only sent keys change, null clears.',
  })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsObject()
  custom_fields?: Record<string, unknown>;

  @CreditLimitReasonField()
  creditLimitReason?: string;
}

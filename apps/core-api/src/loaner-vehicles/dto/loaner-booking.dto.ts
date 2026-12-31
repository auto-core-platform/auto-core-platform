import { LoanerPickerlDto } from './loaner-vehicle.dto.js';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  LoanerClaimRule,
  CostBearer,
  LoanerBookingStatus,
  LoanerTimeReason,
  LoanerVehicleStatus,
} from '@prisma/client';
import { LoanerDamageListInputDto } from './loaner-damage.dto.js';
import { LoanerChargeInputDto } from './loaner-charge.dto.js';
import { LOANER_CHARGE_MAX_PER_REQUEST } from '../loaner-charge.rules.js';
import {
  LoanerDriverResponseDto,
  LoanerHandOverDriverDto,
} from './loaner-driver.dto.js';
import { MAX_LOANER_DRIVERS } from '../loaner.constants.js';
import {
  MAX_LOANER_DAILY_RATE_CENTS,
  MAX_LOANER_FEE_CENTS,
  MAX_LOANER_ODOMETER_KM,
  MaxLoanerDailyRate,
  MaxLoanerFee,
  MaxLoanerOdometer,
} from '../loaner-limits.js';

export const LOANER_RETURN_COST_BEARERS = [
  CostBearer.CUSTOMER,
  CostBearer.GOODWILL,
  CostBearer.WARRANTY,
] as const;

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/** AUT-3994: the daily rate agreed for one loan. */
class LoanerAgreedRateInputDto {
  @ApiPropertyOptional({
    maximum: MAX_LOANER_DAILY_RATE_CENTS,
    description:
      'Agreed daily rate incl. VAT; omit to keep the default. Fixed from handover.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @MaxLoanerDailyRate()
  dailyRateCents?: number;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Why the rate differs; required to make a loan free (0).',
  })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @MaxLength(500)
  dailyRateReason?: string;
}

export class CreateLoanerBookingDto extends LoanerAgreedRateInputDto {
  @ApiProperty()
  @IsUUID()
  loanerVehicleId!: string;

  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  plannedFrom!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  plannedTo!: string;

  @ApiPropertyOptional({
    description: 'Confirms a loan longer than 14 days.',
  })
  @IsOptional()
  @IsBoolean()
  confirmLongPeriod?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  notes?: string;
}

export class UpdateLoanerBookingDto extends LoanerAgreedRateInputDto {
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  plannedFrom?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  plannedTo?: string;

  @ApiPropertyOptional({
    description: 'Confirms a loan longer than 14 days.',
  })
  @IsOptional()
  @IsBoolean()
  confirmLongPeriod?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  notes?: string | null;
}

export class HandOverLoanerBookingDto extends LoanerDamageListInputDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Real time of the handover; default now, never later.',
  })
  @IsOptional()
  @IsISO8601()
  handedOverAt?: string;

  @ApiPropertyOptional({
    enum: LoanerTimeReason,
    description: 'Required for a time more than 15 minutes back.',
  })
  @IsOptional()
  @IsIn(Object.values(LoanerTimeReason))
  timeReason?: LoanerTimeReason;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'New planned end; required when the hand-over is at or after the planned one.',
  })
  @IsOptional()
  @IsISO8601()
  plannedTo?: string;

  @ApiPropertyOptional({
    description: 'Confirms a loan longer than 14 days.',
  })
  @IsOptional()
  @IsBoolean()
  confirmLongPeriod?: boolean;

  @ApiProperty({ maximum: MAX_LOANER_ODOMETER_KM })
  @IsInt()
  @Min(0)
  @MaxLoanerOdometer()
  odometerOut!: number;

  @ApiPropertyOptional({
    description:
      'Confirms a reading far above the last known odometer of the vehicle.',
  })
  @IsOptional()
  @IsBoolean()
  confirmOdometerJump?: boolean;

  @ApiPropertyOptional({
    description:
      'Confirms a hand-over well before the planned start; the start moves to now.',
  })
  @IsOptional()
  @IsBoolean()
  confirmEarlyHandover?: boolean;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  fuelOut!: number;

  @ApiProperty()
  @IsBoolean()
  driverLicenceChecked!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  licenceCheckedById?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  damageNotesOut?: string;

  @ApiProperty({
    type: () => [LoanerHandOverDriverDto],
    description: 'The first entry takes the car, further ones may drive it.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LOANER_DRIVERS)
  @ValidateNested({ each: true })
  @Type(() => LoanerHandOverDriverDto)
  drivers!: LoanerHandOverDriverDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  abroadAllowed?: boolean;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @MaxLength(200)
  abroadCountries?: string;
}

export class ReturnLoanerBookingDto extends LoanerDamageListInputDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Real time of the return; default now, never later.',
  })
  @IsOptional()
  @IsISO8601()
  returnedAt?: string;

  @ApiPropertyOptional({
    enum: LoanerTimeReason,
    description: 'Required for a time more than 15 minutes back.',
  })
  @IsOptional()
  @IsIn(Object.values(LoanerTimeReason))
  timeReason?: LoanerTimeReason;

  @ApiProperty({ maximum: MAX_LOANER_ODOMETER_KM })
  @IsInt()
  @Min(0)
  @MaxLoanerOdometer()
  odometerIn!: number;

  @ApiPropertyOptional({
    description:
      'Confirms an unusually long distance for the duration of the loan.',
  })
  @IsOptional()
  @IsBoolean()
  confirmOdometerJump?: boolean;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  fuelIn!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  damageNotesIn?: string;

  @ApiPropertyOptional({
    description:
      'Links this workshop order (same customer, not invoiced or cancelled) before the cost is booked.',
  })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional({
    enum: LOANER_RETURN_COST_BEARERS,
    description: 'Who bears the loaner cost (default CUSTOMER).',
  })
  @IsOptional()
  @IsIn(LOANER_RETURN_COST_BEARERS)
  costBearer?: (typeof LOANER_RETURN_COST_BEARERS)[number];

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_LOANER_FEE_CENTS,
    description:
      'Loaner cost in cents incl. VAT; defaults to the proposal (actual days x daily rate).',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @MaxLoanerFee()
  feeCents?: number;

  @ApiPropertyOptional({
    description:
      'Reason; required when the cost differs from the proposal or is not charged to the customer.',
  })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  feeReason?: string;

  @ApiPropertyOptional({
    type: [LoanerChargeInputDto],
    description: 'Further costs, each its own line (fuel, fine, toll, ...).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LOANER_CHARGE_MAX_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => LoanerChargeInputDto)
  charges?: LoanerChargeInputDto[];
}

export class CorrectLoanerReturnDto extends LoanerDamageListInputDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Corrected handover time; omit to keep it.',
  })
  @IsOptional()
  @IsISO8601()
  handedOverAt?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Corrected return time; omit to keep it.',
  })
  @IsOptional()
  @IsISO8601()
  returnedAt?: string;

  @ApiProperty({ maximum: MAX_LOANER_ODOMETER_KM })
  @IsInt()
  @Min(0)
  @MaxLoanerOdometer()
  odometerIn!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  fuelIn!: number;

  @ApiPropertyOptional({
    maxLength: 5000,
    description: 'Omit to keep the text, send an empty string to clear it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  damageNotesIn?: string;

  @ApiProperty({ maxLength: 500, description: 'Why the return is corrected.' })
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  confirmOdometerJump?: boolean;
}

export class LoanerReturnCostPreviewQueryDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Real time of the return; default now.',
  })
  @IsOptional()
  @IsISO8601()
  returnedAt?: string;
}

export class LoanerFeeCorrectionDto {
  @ApiProperty({ enum: ['UPDATED', 'BILLED', 'MANUAL'] })
  outcome!: 'UPDATED' | 'BILLED' | 'MANUAL';

  @ApiProperty()
  oldDays!: number;

  @ApiProperty()
  newDays!: number;

  @ApiProperty({ description: 'Incl. VAT.' })
  oldCents!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Incl. VAT. Null without a daily rate.',
  })
  newCents!: number | null;
}

export class LoanerReturnCostPreviewDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Incl. VAT.' })
  dailyRateCents!: number | null;

  @ApiProperty()
  plannedDays!: number;

  @ApiProperty()
  actualDays!: number;

  @ApiProperty()
  lateDays!: number;

  @ApiProperty({ type: Number, nullable: true })
  tankLiters!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Incl. VAT.' })
  fuelPriceCentsPerLiter!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Incl. VAT.' })
  fuelFlatFeeCents!: number | null;

  @ApiProperty({
    description: 'An account for non-taxable lines is configured.',
  })
  nonTaxableAccountSet!: boolean;

  @ApiProperty({
    type: [String],
    description: 'Charge kinds billed as not taxable.',
  })
  nonTaxableKinds!: string[];

  @ApiProperty({ description: 'Incl. VAT.' })
  suggestedCents!: number;

  @ApiProperty({ type: Number, nullable: true })
  fuelOut!: number | null;

  @ApiProperty({ type: String, nullable: true })
  workshopOrderId!: string | null;

  @ApiProperty({
    description: 'Customer of the loan; only their orders can be linked.',
  })
  customerId!: string;

  @ApiProperty()
  orderInvoiced!: boolean;

  @ApiProperty({
    description:
      'Only with split invoicing can goodwill/warranty be booked as cost bearer.',
  })
  splitInvoicingEnabled!: boolean;
}

export class RecordLoanerContactDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description: 'What was agreed, e.g. "comes at 4 pm".',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class LoanerBookingContactDto {
  @ApiProperty()
  at!: Date;

  @ApiProperty({ type: String, nullable: true })
  by!: string | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;
}

export class LoanerOverdueQueryDto {
  @ApiPropertyOptional({
    description:
      'Evaluation timestamp for overdue detection (defaults to server now).',
    format: 'date-time',
  })
  @IsOptional()
  @IsISO8601()
  asOf?: string;
}

export class LoanerBookingCustomerSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ type: String, nullable: true })
  companyName!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted without customer.read.',
  })
  phone?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted without customer.read.',
  })
  addressStreet?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted without customer.read.',
  })
  addressZip?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted without customer.read.',
  })
  addressCity?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted without customer.read.',
  })
  addressCountry?: string | null;
}

export class LoanerBookingFleetVehicleDto {
  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vin!: string | null;
}

export class LoanerBookingLegalEntityDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  addressStreet!: string | null;

  @ApiProperty({ type: String, nullable: true })
  addressLine2!: string | null;

  @ApiProperty({ type: String, nullable: true })
  addressZip!: string | null;

  @ApiProperty({ type: String, nullable: true })
  addressCity!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vatId!: string | null;
}

export class LoanerBookingVehicleSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  siteId!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Incl. VAT.',
  })
  dailyRateCents?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  insuranceNote?: string | null;

  @ApiPropertyOptional({
    type: () => LoanerPickerlDto,
    nullable: true,
    description: 'Only on the booking detail.',
  })
  pickerl?: LoanerPickerlDto | null;

  @ApiProperty({ type: () => LoanerBookingFleetVehicleDto, nullable: true })
  vehicle!: LoanerBookingFleetVehicleDto | null;

  @ApiPropertyOptional({
    type: () => LoanerBookingLegalEntityDto,
    nullable: true,
  })
  legalEntity?: LoanerBookingLegalEntityDto | null;
}

export class LoanerBookingWorkshopOrderSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    description: 'Human-readable order number, e.g. WO-2026-0006.',
  })
  orderNumber!: string;
}

export class LoanerBookingResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  loanerVehicleId!: string;

  @ApiProperty({ type: String, nullable: true })
  workshopOrderId!: string | null;

  @ApiPropertyOptional()
  customerId?: string;

  @ApiProperty()
  plannedFrom!: Date;

  @ApiProperty()
  plannedTo!: Date;

  @ApiProperty({ enum: LoanerBookingStatus })
  status!: LoanerBookingStatus;

  @ApiProperty({ type: Date, nullable: true })
  handedOverAt!: Date | null;

  @ApiProperty({ type: Date, nullable: true })
  returnedAt!: Date | null;

  @ApiProperty({ type: Number, nullable: true })
  odometerOut!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  odometerIn!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fuelOut!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fuelIn!: number | null;

  @ApiProperty({ type: String, nullable: true })
  damageNotesOut!: string | null;

  @ApiProperty({ type: String, nullable: true })
  damageNotesIn!: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Deadline for a damage claim after the return.',
  })
  damageClaimDueOn!: string | null;

  @ApiProperty({ enum: LoanerClaimRule, nullable: true })
  damageClaimRule!: LoanerClaimRule | null;

  @ApiPropertyOptional()
  driverLicenceChecked?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  licenceCheckedById?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  licenceCheckedByName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  notes?: string | null;

  @ApiPropertyOptional()
  abroadAllowed?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  abroadCountries?: string | null;

  @ApiPropertyOptional({
    type: () => [LoanerDriverResponseDto],
    description: 'Only on the detail, with loaner.booking.update.',
  })
  drivers?: LoanerDriverResponseDto[];

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Agreed daily rate incl. VAT; 0 = free.',
  })
  dailyRateCents?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  dailyRateReason?: string | null;

  @ApiPropertyOptional({
    type: () => LoanerBookingContactDto,
    nullable: true,
    description:
      'Latest contact with the customer since the hand-over. Omitted without customer.read.',
  })
  contact?: LoanerBookingContactDto | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiPropertyOptional({
    enum: ['ATTACHED', 'NOT_CHARGED', 'NO_ORDER', 'ORDER_INVOICED'],
    description: 'Set on return: what happened with the loaner cost.',
  })
  feeOutcome?: 'ATTACHED' | 'NOT_CHARGED' | 'NO_ORDER' | 'ORDER_INVOICED';

  @ApiPropertyOptional({
    type: () => LoanerFeeCorrectionDto,
    description:
      'Set on a time correction that changes the loan days: what happened with the cost.',
  })
  feeCorrection?: LoanerFeeCorrectionDto;

  @ApiPropertyOptional({
    description: 'Set on return: number of new damages recorded.',
  })
  newDamageCount?: number;

  @ApiPropertyOptional({
    enum: LoanerVehicleStatus,
    description: 'Set on return: status of the vehicle after the return.',
  })
  vehicleStatus?: LoanerVehicleStatus;

  @ApiPropertyOptional({ type: () => LoanerBookingCustomerSummaryDto })
  customer?: LoanerBookingCustomerSummaryDto;

  @ApiPropertyOptional({ type: () => LoanerBookingVehicleSummaryDto })
  loanerVehicle?: LoanerBookingVehicleSummaryDto;

  @ApiPropertyOptional({ type: () => LoanerBookingWorkshopOrderSummaryDto })
  workshopOrder?: LoanerBookingWorkshopOrderSummaryDto;
}

export class LoanerBookingListResponseDto {
  @ApiProperty({ type: [LoanerBookingResponseDto] })
  data!: LoanerBookingResponseDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Cursor of the next page; null on the last page.',
  })
  nextCursor?: string | null;
}

export class LoanerLastReturnResponseDto {
  @ApiProperty({ type: () => LoanerBookingResponseDto, nullable: true })
  booking!: LoanerBookingResponseDto | null;
}

export class LoanerBookingListQueryDto {
  @ApiPropertyOptional({ description: 'Only bookings of this loaner vehicle.' })
  @IsOptional()
  @IsUUID()
  loanerVehicleId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Only bookings out at or after this time: real hand-over to return (open loans until now), planned period if never handed over.',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Only bookings out at or before this time: real hand-over, planned start if never handed over.',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({
    enum: LoanerBookingStatus,
    isArray: true,
    description: 'Comma separated statuses.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsIn(Object.values(LoanerBookingStatus), { each: true })
  status?: LoanerBookingStatus[];

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 200,
    description: 'Page size; without it the whole matching list is returned.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? value : Number(value),
  )
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ description: 'nextCursor of the previous page.' })
  @IsOptional()
  @IsString()
  cursor?: string;
}

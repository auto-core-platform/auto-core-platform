import {
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';
import {
  TyreRimType,
  TyreSeason,
  TyreSetEventType,
  TyreSetStatus,
  TyreVehicleWeightClass,
} from '@prisma/client';
import {
  CreateTyreWheelDto,
  TyreEvaluationResponseDto,
  TyreMeasurementResponseDto,
} from '../../tyre-measurement/tyre-measurement.dto.js';

export class TreadDepthDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  FL?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  FR?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  RL?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  RR?: number;
}

export class CreateTyreSetDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiProperty()
  @IsString()
  label!: string;

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  @IsEnum(TyreSeason)
  season!: TyreSeason;

  @ApiPropertyOptional({
    default: 4,
    description:
      'With `wheels`: must equal their number, which is also the default.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  tyreCount?: number;

  @ApiPropertyOptional({ enum: TyreRimType, enumName: 'TyreRimType' })
  @IsOptional()
  @IsEnum(TyreRimType)
  rimType?: TyreRimType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  brand?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  model?: string;

  @ApiPropertyOptional({ example: '245/45 R18' })
  @IsOptional()
  @IsString()
  dimension?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dotCodes?: string[];

  @ApiPropertyOptional({ type: TreadDepthDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TreadDepthDto)
  treadDepthMm?: TreadDepthDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  conditionNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  binLabel?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  plannedSwapOn?: string;

  @ApiPropertyOptional({
    type: [CreateTyreWheelDto],
    description:
      'Measurement recorded with the CHECK_IN; requires vehicleId and locationId.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique((wheel: CreateTyreWheelDto) => wheel.position)
  @ValidateNested({ each: true })
  @Type(() => CreateTyreWheelDto)
  wheels?: CreateTyreWheelDto[];

  @ApiPropertyOptional({
    description:
      'Stores `wheels` although one of them has another season than the set.',
  })
  @IsOptional()
  @IsBoolean()
  confirmSeasonMismatch?: boolean;

  @ApiPropertyOptional({
    enum: TyreVehicleWeightClass,
    description: 'Weight class for the readings; defaults to UP_TO_3500_KG.',
  })
  @IsOptional()
  @IsEnum(TyreVehicleWeightClass)
  weightClass?: TyreVehicleWeightClass;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  odometer?: number;

  @ApiPropertyOptional({
    description:
      'Puts the storage fee of the current season on workshopOrderId as a FEE line (needs a configured fee).',
  })
  @IsOptional()
  @IsBoolean()
  billStorageFee?: boolean;

  @ApiPropertyOptional({
    description:
      'Stores the set although its bin is already occupied (TYRE_BIN_OCCUPIED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOccupiedBin?: boolean;
}

export class UpdateTyreSetDto {
  @ApiPropertyOptional({
    description:
      'Reassigns the set to another customer; the history names both. A linked vehicle must not have another holder.',
  })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicleId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({ enum: TyreSeason, enumName: 'TyreSeason' })
  @IsOptional()
  @IsEnum(TyreSeason)
  season?: TyreSeason;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  tyreCount?: number;

  @ApiPropertyOptional({ enum: TyreRimType, enumName: 'TyreRimType' })
  @IsOptional()
  @IsEnum(TyreRimType)
  rimType?: TyreRimType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  brand?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  model?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dimension?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dotCodes?: string[];

  @ApiPropertyOptional({ type: TreadDepthDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TreadDepthDto)
  treadDepthMm?: TreadDepthDto | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  conditionNotes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  binLabel?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  plannedSwapOn?: string | null;
}

export class TyreSetLocationActionDto {
  @ApiPropertyOptional({
    description:
      'CHECK_IN only: new number of wheels of the set; must equal the number of measured wheels.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  tyreCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  binLabel?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  odometer?: number;

  @ApiPropertyOptional({
    enum: TyreRimType,
    enumName: 'TyreRimType',
    description: 'Applied with a check-in; omitted keeps the stored value.',
  })
  @IsOptional()
  @IsEnum(TyreRimType)
  rimType?: TyreRimType;

  @ApiPropertyOptional({ type: TreadDepthDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TreadDepthDto)
  treadDepthMm?: TreadDepthDto;

  @ApiPropertyOptional({
    type: [CreateTyreWheelDto],
    description:
      'Measurements recorded with this event; supported on check-in, check-out and inspection.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ArrayUnique((wheel: CreateTyreWheelDto) => wheel.position)
  @ValidateNested({ each: true })
  @Type(() => CreateTyreWheelDto)
  wheels?: CreateTyreWheelDto[];

  @ApiPropertyOptional({
    description:
      'Stores `wheels` although one of them has another season than the set.',
  })
  @IsOptional()
  @IsBoolean()
  confirmSeasonMismatch?: boolean;

  @ApiPropertyOptional({
    enum: TyreVehicleWeightClass,
    description:
      'Weight class for the recorded readings; defaults to UP_TO_3500_KG.',
  })
  @IsOptional()
  @IsEnum(TyreVehicleWeightClass)
  weightClass?: TyreVehicleWeightClass;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional({
    description:
      'Check-out only: hands out this set although another one is assigned to workshopOrderId.',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherSet?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString({ strict: true })
  occurredAt?: string;

  @ApiPropertyOptional({
    description:
      'Puts the storage fee of the current season on workshopOrderId as a FEE line (needs a configured fee).',
  })
  @IsOptional()
  @IsBoolean()
  billStorageFee?: boolean;

  @ApiPropertyOptional({
    description:
      'Check-out only: hand the set out although it belongs to another customer (TYRE_SET_OTHER_OWNER).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherOwner?: boolean;

  @ApiPropertyOptional({
    description:
      'Stores the set although its bin is already occupied (TYRE_BIN_OCCUPIED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOccupiedBin?: boolean;
}

export class BillTyreStorageFeeDto {
  @ApiProperty({ description: 'Open work order that gets the FEE line.' })
  @IsUUID()
  workshopOrderId!: string;
}

export class TyreSetEventResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: TyreSetEventType, enumName: 'TyreSetEventType' })
  eventType!: TyreSetEventType;

  @ApiProperty()
  occurredAt!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  workshopOrderId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  fromLocationId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  toLocationId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  odometer!: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  note!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Staff member who recorded the event.',
  })
  actorName?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Rack and Fach the set left, e.g. "RL-A · V-1".',
  })
  fromPlace?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Rack and Fach the set reached, or where it was inspected.',
  })
  toPlace?: string | null;

  @ApiPropertyOptional({
    type: String,
    description: 'OWNER_CHANGED only; omitted without customer.read.',
  })
  previousOwnerName?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'OWNER_CHANGED only; omitted without customer.read.',
  })
  newOwnerName?: string;
}

export class TyreSetNextWorkshopOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ format: 'date-time' })
  scheduledStartAt!: string;
}

export class TyreSetResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'TS-000042' })
  number!: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Omitted without customer.read.',
  })
  customerId?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  vehicleId!: string | null;

  @ApiProperty()
  siteId!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  locationId!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiProperty()
  label!: string;

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  season!: TyreSeason;

  @ApiProperty()
  tyreCount!: number;

  @ApiProperty({
    enum: TyreRimType,
    enumName: 'TyreRimType',
    nullable: true,
    description: 'Null: nobody said. NONE: tyres only.',
  })
  rimType!: TyreRimType | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  brand!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  model!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  dimension!: string | null;

  @ApiProperty({ type: [String] })
  dotCodes!: string[];

  @ApiPropertyOptional({ nullable: true })
  treadDepthMm!: Record<string, number> | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  conditionNotes!: string | null;

  @ApiProperty({ enum: TyreSetStatus, enumName: 'TyreSetStatus' })
  status!: TyreSetStatus;

  @ApiPropertyOptional({ nullable: true, type: String })
  storedSince!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  plannedSwapOn!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When the season-swap reminder was last mailed (AUT-2100).',
  })
  swapRemindedAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'When the customer was last told that the tyres need replacing (AUT-4196).',
  })
  customerInformedAt?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  binLabel!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '2026-W',
    description: 'Storage season the fee was put on an order for.',
  })
  storageFeePeriod?: string | null;

  @ApiPropertyOptional({
    description:
      'A fee billed now is due: for the current stay of a stored set, else for a check-in today.',
  })
  storageFeeOpen?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description:
      'The wheels of this stored set have stood at the staging place since then (AUT-4198).',
  })
  preparedSince?: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      'Set detail only: when the wheels were last put back on the shelf.',
  })
  returnedToShelfAt?: string | null;

  @ApiPropertyOptional({ type: [TyreSetEventResponseDto] })
  events?: TyreSetEventResponseDto[];

  @ApiPropertyOptional({
    description:
      'Set detail only: a disposal consent record exists (GET :id/disposal).',
  })
  hasDisposalRecord?: boolean;

  @ApiPropertyOptional({
    type: TyreMeasurementResponseDto,
    nullable: true,
    description: 'Most recent tyre measurement linked to this set.',
  })
  latestMeasurement?: TyreMeasurementResponseDto | null;

  @ApiPropertyOptional({
    type: 'object',
    nullable: true,
    additionalProperties: { $ref: getSchemaPath(TyreEvaluationResponseDto) },
    description:
      'Detail only, set without measurement: evaluation of the stored tread depths per wheel position (FL, FR, RL, RR) with the same rules as a measurement.',
  })
  recordedEvaluation?: Record<string, TyreEvaluationResponseDto> | null;

  @ApiPropertyOptional({
    type: TyreSetNextWorkshopOrderDto,
    nullable: true,
    description:
      'Due-for-swap list only: earliest open scheduled order of the same vehicle and site.',
  })
  nextWorkshopOrder?: TyreSetNextWorkshopOrderDto | null;

  @ApiPropertyOptional({ type: String })
  customerName?: string;

  @ApiPropertyOptional({
    description: "The set's vehicle now has another holder than the set.",
  })
  otherHolder?: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  vehiclePlate?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  customerPhone?: string | null;

  @ApiFurtherPhones()
  customerFurtherPhones?: CustomerPhoneNumberDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  customerEmail?: string | null;
}

export class UpdateTyreStorageSettingsDto {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'object',
      required: ['recommendedBelowMm'],
      properties: {
        recommendedBelowMm: { type: 'number', maximum: 20 },
        legalMinimumMm: { type: 'number' },
      },
    },
    description:
      'Profile-keyed amber overrides; may only raise defaults. Omission preserves saved values; {} resets them. Legal minima cannot change.',
  })
  @IsOptional()
  @IsObject()
  recommendationOverrides?: Record<
    string,
    { recommendedBelowMm: number; legalMinimumMm?: number }
  >;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt()
  @Min(1)
  @Max(12)
  summerSwapMonth!: number;

  @ApiProperty({ minimum: 1, maximum: 31 })
  @IsInt()
  @Min(1)
  @Max(31)
  summerSwapDay!: number;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt()
  @Min(1)
  @Max(12)
  winterSwapMonth!: number;

  @ApiProperty({ minimum: 1, maximum: 31 })
  @IsInt()
  @Min(1)
  @Max(31)
  winterSwapDay!: number;

  @ApiProperty({ minimum: 1, maximum: 180 })
  @IsInt()
  @Min(1)
  @Max(180)
  dueForSwapDays!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  tyreQrScanEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  tyrePrepareListEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  tyreStorageReceiptEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  prepareLeadWorkingDays?: number;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    minimum: 1,
    maximum: 1000000,
    description:
      'Net storage fee per season in cents; null removes the fee. Omission keeps the saved value.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000000)
  storageFeeCents?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: 120,
    description: 'Text of the fee position on the order.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  storageFeeDescription?: string | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 26,
    description:
      'Weeks after a swap day before the next fee of a still stored set is open. Omission keeps the saved value.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(26)
  storageFeeGraceWeeks?: number;
}

export class TyreStorageSettingsResponseDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'object',
      required: ['recommendedBelowMm'],
      properties: { recommendedBelowMm: { type: 'number' } },
    },
  })
  @IsObject()
  recommendationOverrides!: Record<string, { recommendedBelowMm: number }>;

  @ApiProperty()
  summerSwapMonth!: number;

  @ApiProperty()
  summerSwapDay!: number;

  @ApiProperty()
  winterSwapMonth!: number;

  @ApiProperty()
  winterSwapDay!: number;

  @ApiProperty()
  dueForSwapDays!: number;

  @ApiProperty()
  tyreQrScanEnabled!: boolean;

  @ApiProperty()
  tyrePrepareListEnabled!: boolean;

  @ApiProperty()
  tyreStorageReceiptEnabled!: boolean;

  @ApiProperty({ minimum: 1, maximum: 10 })
  prepareLeadWorkingDays!: number;

  @ApiProperty({ nullable: true, type: Number })
  storageFeeCents!: number | null;

  @ApiProperty({ nullable: true, type: String })
  storageFeeDescription!: string | null;

  @ApiProperty({ minimum: 0, maximum: 26 })
  storageFeeGraceWeeks!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-W',
    description:
      'Storage season a check-in today is billed for; null while no fee is configured.',
  })
  storageFeeCurrentPeriod!: string | null;
}

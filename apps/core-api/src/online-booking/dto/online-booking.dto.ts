import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BayKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_APPOINTMENT_TYPE_DURATION_MINUTES,
  MAX_APPOINTMENT_TYPE_NAME_LENGTH,
  MAX_PRIVACY_NOTICE_URL_LENGTH,
  MIN_APPOINTMENT_TYPE_DURATION_MINUTES,
  ONLINE_BOOKING_RULE_LIMITS as LIMITS,
} from '../online-booking.constants.js';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function trimToNull(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() || null : value;
}

export class OnlineBookingSiteStatusDto {
  @ApiProperty()
  siteId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true, type: String })
  publicSlug!: string | null;

  @ApiProperty({ description: 'True for the site the user is working in' })
  isActive!: boolean;
}

export class OnlineBookingRulesDto {
  @ApiProperty({ description: 'Earliest bookable slot, hours from now' })
  minLeadHours!: number;

  @ApiProperty({ description: 'Booking horizon in days' })
  maxDaysAhead!: number;

  @ApiProperty({ description: 'Max online appointments per local day' })
  dailyOnlineCap!: number;

  @ApiProperty({ description: 'Share of the day capacity online may use' })
  onlineSharePercent!: number;

  @ApiProperty({ description: 'Lifetime of a verified request in hours' })
  holdTtlHours!: number;
}

export class OnlineBookingSettingsResponseDto {
  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({
    description:
      'Requests in HELD or PENDING_VERIFICATION; switching off closes them',
  })
  openRequestCount!: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Slot grid of the site in minutes; customers see durations rounded up to it. Null while online booking is off',
  })
  slotMinutes!: number | null;

  @ApiProperty({ nullable: true, type: String })
  publicSlug!: string | null;

  @ApiProperty({ nullable: true, type: String })
  siteId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  siteName!: string | null;

  @ApiProperty({
    type: [OnlineBookingSiteStatusDto],
    description:
      'Booking link state of every site of the tenant; empty while online booking is off',
  })
  sites!: OnlineBookingSiteStatusDto[];

  @ApiProperty({
    description:
      'False while no email can be sent (NOTIFICATION_EMAIL_MODE off): customers cannot receive the confirmation code',
  })
  emailDeliveryAvailable!: boolean;

  @ApiProperty({
    nullable: true,
    type: () => OnlineBookingRulesDto,
    description:
      'Booking rules of the site; null while online booking is off or the site has no settings row',
  })
  rules!: OnlineBookingRulesDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Privacy notice link of the booking page of the active site',
  })
  privacyNoticeUrl!: string | null;
}

export class UpdateOnlineBookingSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: 'werkstatt-wien' })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  publicSlug?: string;

  @ApiPropertyOptional({
    description: 'Creates the booking link of the active site if it has none',
  })
  @IsOptional()
  @IsBoolean()
  createLink?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: MAX_PRIVACY_NOTICE_URL_LENGTH,
    description:
      'http(s) link to the privacy notice of the active site; empty or null removes it',
  })
  @IsOptional()
  @Transform(({ value }) => trimToNull(value))
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    disallow_auth: true,
  })
  @MaxLength(MAX_PRIVACY_NOTICE_URL_LENGTH)
  privacyNoticeUrl?: string | null;

  @ApiPropertyOptional({
    minimum: LIMITS.minLeadHours.min,
    maximum: LIMITS.minLeadHours.max,
  })
  @IsOptional()
  @IsInt()
  @Min(LIMITS.minLeadHours.min)
  @Max(LIMITS.minLeadHours.max)
  minLeadHours?: number;

  @ApiPropertyOptional({
    minimum: LIMITS.maxDaysAhead.min,
    maximum: LIMITS.maxDaysAhead.max,
  })
  @IsOptional()
  @IsInt()
  @Min(LIMITS.maxDaysAhead.min)
  @Max(LIMITS.maxDaysAhead.max)
  maxDaysAhead?: number;

  @ApiPropertyOptional({
    minimum: LIMITS.dailyOnlineCap.min,
    maximum: LIMITS.dailyOnlineCap.max,
  })
  @IsOptional()
  @IsInt()
  @Min(LIMITS.dailyOnlineCap.min)
  @Max(LIMITS.dailyOnlineCap.max)
  dailyOnlineCap?: number;

  @ApiPropertyOptional({
    minimum: LIMITS.onlineSharePercent.min,
    maximum: LIMITS.onlineSharePercent.max,
  })
  @IsOptional()
  @IsInt()
  @Min(LIMITS.onlineSharePercent.min)
  @Max(LIMITS.onlineSharePercent.max)
  onlineSharePercent?: number;

  @ApiPropertyOptional({
    minimum: LIMITS.holdTtlHours.min,
    maximum: LIMITS.holdTtlHours.max,
  })
  @IsOptional()
  @IsInt()
  @Min(LIMITS.holdTtlHours.min)
  @Max(LIMITS.holdTtlHours.max)
  holdTtlHours?: number;
}

export class WorkshopAppointmentTypeResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  defaultDurationMinutes!: number;

  @ApiProperty()
  isOnlineBookable!: boolean;

  @ApiProperty({ enum: BayKind, nullable: true })
  requiredBayKind!: BayKind | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;
}

export class CreateWorkshopAppointmentTypeDto {
  @ApiProperty({ maxLength: MAX_APPOINTMENT_TYPE_NAME_LENGTH })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_APPOINTMENT_TYPE_NAME_LENGTH)
  name!: string;

  @ApiProperty({
    minimum: MIN_APPOINTMENT_TYPE_DURATION_MINUTES,
    maximum: MAX_APPOINTMENT_TYPE_DURATION_MINUTES,
  })
  @IsInt()
  @Min(MIN_APPOINTMENT_TYPE_DURATION_MINUTES)
  @Max(MAX_APPOINTMENT_TYPE_DURATION_MINUTES)
  defaultDurationMinutes!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isOnlineBookable?: boolean;

  @ApiPropertyOptional({ enum: BayKind, nullable: true })
  @IsOptional()
  @IsEnum(BayKind)
  requiredBayKind?: BayKind | null;
}

export class UpdateWorkshopAppointmentTypeDto {
  @ApiPropertyOptional({ maxLength: MAX_APPOINTMENT_TYPE_NAME_LENGTH })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_APPOINTMENT_TYPE_NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional({
    minimum: MIN_APPOINTMENT_TYPE_DURATION_MINUTES,
    maximum: MAX_APPOINTMENT_TYPE_DURATION_MINUTES,
  })
  @IsOptional()
  @IsInt()
  @Min(MIN_APPOINTMENT_TYPE_DURATION_MINUTES)
  @Max(MAX_APPOINTMENT_TYPE_DURATION_MINUTES)
  defaultDurationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isOnlineBookable?: boolean;

  @ApiPropertyOptional({ enum: BayKind, nullable: true })
  @IsOptional()
  @IsEnum(BayKind)
  requiredBayKind?: BayKind | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

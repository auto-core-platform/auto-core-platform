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
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_APPOINTMENT_TYPE_DURATION_MINUTES,
  MAX_APPOINTMENT_TYPE_NAME_LENGTH,
  MIN_APPOINTMENT_TYPE_DURATION_MINUTES,
  PUBLIC_SLUG_PATTERN,
} from '../online-booking.constants.js';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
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

export class OnlineBookingSettingsResponseDto {
  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({
    description:
      'Requests in HELD or PENDING_VERIFICATION; switching off closes them',
  })
  openRequestCount!: number;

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
  @Matches(PUBLIC_SLUG_PATTERN)
  publicSlug?: string;

  @ApiPropertyOptional({
    description: 'Creates the booking link of the active site if it has none',
  })
  @IsOptional()
  @IsBoolean()
  createLink?: boolean;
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

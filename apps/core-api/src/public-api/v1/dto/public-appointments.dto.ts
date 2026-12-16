import {
  PHONE_NUMBER_MAX_LENGTH,
  PhoneNumber,
} from '../../../common/decorators/phone-number.decorator.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PublicAppointmentCustomerDto {
  @ApiProperty({ maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ format: 'email', maxLength: 320 })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiPropertyOptional({ maxLength: PHONE_NUMBER_MAX_LENGTH })
  @IsOptional()
  @PhoneNumber()
  phone?: string;
}

export class PublicAppointmentVehicleDto {
  @ApiProperty({ maxLength: 32 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  plate!: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  make?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;
}

/** Request body of POST /api/public/v1/appointments (ADR-0042 section 4). */
export class CreatePublicAppointmentDto {
  @ApiProperty({
    format: 'uuid',
    description: 'An active site of the key tenant.',
  })
  @IsString()
  @IsNotEmpty()
  site_id!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Active appointment type of the tenant. It sets the duration; send duration_minutes instead when the tenant has no types.',
  })
  @IsOptional()
  @IsString()
  appointment_type_id?: string;

  @ApiPropertyOptional({
    minimum: 5,
    maximum: 1440,
    description:
      'Explicit duration in minutes, used only without appointment_type_id. Rounded up to the site slot grid.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(1440)
  duration_minutes?: number;

  @ApiProperty({
    format: 'date-time',
    description:
      'Start on the site slot grid, inside opening hours, 2 h to 90 days ahead.',
  })
  @IsISO8601()
  scheduled_start_at!: string;

  @ApiProperty({ type: PublicAppointmentCustomerDto })
  @ValidateNested()
  @Type(() => PublicAppointmentCustomerDto)
  customer!: PublicAppointmentCustomerDto;

  @ApiProperty({ type: PublicAppointmentVehicleDto })
  @ValidateNested()
  @Type(() => PublicAppointmentVehicleDto)
  vehicle!: PublicAppointmentVehicleDto;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reported_issue?: string;
}

export class PublicWouldChangeDto {
  @ApiProperty({ example: 'WorkshopOrder' }) entity!: string;
  @ApiProperty({ enum: ['create', 'update', 'delete'] }) op!: string;
  @ApiProperty() provisional!: boolean;
}

/** Fixed projection of an appointment request. It never carries payload, preview, bay or customer matches. */
export class PublicAppointmentRequestResultDto {
  @ApiProperty({ enum: ['needs_approval'] }) status!: 'needs_approval';
  @ApiProperty({ format: 'uuid' }) pending_action_id!: string;
  @ApiProperty({
    format: 'uuid',
    description: 'The Idempotency-Key of the request.',
  })
  command_id!: string;
  @ApiProperty({ format: 'date-time' }) scheduled_start_at!: string;
  @ApiProperty({ format: 'date-time' }) scheduled_end_at!: string;
  @ApiProperty({ type: [PublicWouldChangeDto] })
  would_change!: PublicWouldChangeDto[];
  @ApiPropertyOptional({ format: 'uuid' }) trace_id?: string;
  @ApiPropertyOptional({
    description: 'True when the stored outcome is replayed.',
  })
  replayed?: boolean;
}

export class PublicAppointmentDryRunResultDto {
  @ApiProperty({ enum: [true] }) dry_run!: true;
  @ApiProperty({ enum: ['AUTO', 'PROPOSE', 'HUMAN_ONLY'] }) tier!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  scheduled_start_at!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  scheduled_end_at!: string | null;
  @ApiProperty({ type: [PublicWouldChangeDto] })
  would_change!: PublicWouldChangeDto[];
  @ApiPropertyOptional({ format: 'uuid' }) trace_id?: string;
}

export class PublicAppointmentSlotsQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsString()
  @IsNotEmpty()
  site_id!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  from!: string;

  @ApiProperty({
    format: 'date-time',
    description: 'At most 8 days after from.',
  })
  @IsISO8601()
  to!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsString()
  appointment_type_id?: string;

  @ApiPropertyOptional({ minimum: 5, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(1440)
  duration_minutes?: number;
}

export class PublicAppointmentSlotDto {
  @ApiProperty({ format: 'date-time' }) start_at!: string;
  @ApiProperty({ format: 'date-time' }) end_at!: string;
}

export class PublicAppointmentSlotsDto {
  @ApiProperty() timezone!: string;
  @ApiProperty() slot_minutes!: number;
  @ApiProperty() duration_minutes!: number;
  @ApiProperty({ type: [PublicAppointmentSlotDto] })
  slots!: PublicAppointmentSlotDto[];
}

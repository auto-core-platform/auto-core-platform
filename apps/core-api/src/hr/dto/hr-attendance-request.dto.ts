import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceEventType } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { HR_FIELD_TOO_LONG_CONTEXT } from './hr-field-limits.js';

export enum AttendanceRequestStatusDto {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export class QueryMyAttendanceEntriesDto {
  /** Format and calendar validity are checked in the service (`ATTENDANCE_DAY_INVALID`). */
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsString()
  @MaxLength(64)
  day!: string;
}

export class CreateHrAttendanceRequestDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The wrong entry; leave empty when a punch is missing',
  })
  @IsOptional()
  @IsUUID()
  eventId?: string;

  @ApiPropertyOptional({
    enum: AttendanceEventType,
    enumName: 'AttendanceEventType',
    description: 'The missing punch (ignored when eventId is set)',
  })
  @IsOptional()
  @IsEnum(AttendanceEventType)
  type?: AttendanceEventType;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString({ strict: true })
  occurredAt!: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Return time of a missing break or doctor visit',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  endsAt?: string;

  /** A missing or blank reason is rejected by the service with `ATTENDANCE_NOTE_REQUIRED`. */
  @ApiProperty({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  reason!: string;
}

export class RejectHrAttendanceRequestDto {
  @ApiProperty({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  reason!: string;
}

export class HrAttendanceRequestResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  employeeName!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  eventId!: string | null;

  @ApiProperty({ enum: AttendanceEventType, enumName: 'AttendanceEventType' })
  type!: AttendanceEventType;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Time of the wrong entry',
  })
  previousOccurredAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  occurredAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endsAt!: Date | null;

  @ApiProperty()
  reason!: string;

  @ApiProperty({
    enum: AttendanceRequestStatusDto,
    enumName: 'AttendanceRequestStatus',
  })
  status!: AttendanceRequestStatusDto;

  @ApiProperty({ type: String, nullable: true })
  decisionNote!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

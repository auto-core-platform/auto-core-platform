import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceEventType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class QueryHrAttendanceDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsDateString()
  @Matches(DATE_ONLY_RE, {
    message: 'from must be a date string in YYYY-MM-DD format',
  })
  from!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-08-22' })
  @IsDateString()
  @Matches(DATE_ONLY_RE, {
    message: 'to must be a date string in YYYY-MM-DD format',
  })
  to!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class QueryHrAttendanceSummaryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  /** Format and calendar validity are checked in the service (`ATTENDANCE_DAY_INVALID`), not by a generic 400. */
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  day!: string;
}

export class CreateHrAttendanceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ enum: AttendanceEventType, enumName: 'AttendanceEventType' })
  @IsEnum(AttendanceEventType)
  type!: AttendanceEventType;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  note?: string;
}

export class CancelHrAttendanceDto {
  /** A missing or blank reason is rejected by the service with `ATTENDANCE_NOTE_REQUIRED`. */
  @ApiProperty({ type: String })
  @IsOptional()
  @IsString()
  reason!: string;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Also cancel the partner entry (Kommen+Gehen, or Pause/Arzt+Kommen) in the same transaction with one reason',
  })
  @IsOptional()
  @IsBoolean()
  withPartner?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The partner entry the client shows; the cancel is refused with 409 if the server finds a different partner',
  })
  @IsOptional()
  @IsUUID()
  partnerEventId?: string;
}

export class HrAttendanceShiftBreakDto {
  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString()
  startAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString()
  endAt!: string;
}

export class CreateHrAttendanceShiftDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString()
  clockInAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString()
  clockOutAt!: string;

  @ApiProperty({ type: String })
  @IsString()
  @IsNotEmpty()
  note!: string;

  @ApiPropertyOptional({ type: [HrAttendanceShiftBreakDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => HrAttendanceShiftBreakDto)
  breaks?: HrAttendanceShiftBreakDto[];
}

export class CorrectHrAttendanceDto {
  @ApiPropertyOptional({
    enum: AttendanceEventType,
    enumName: 'AttendanceEventType',
  })
  @IsOptional()
  @IsEnum(AttendanceEventType)
  type?: AttendanceEventType;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @ApiProperty({ type: String })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

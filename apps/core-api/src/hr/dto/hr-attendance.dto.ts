import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceEventType, LeaveType } from '@prisma/client';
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
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { HR_FIELD_TOO_LONG_CONTEXT } from './hr-field-limits.js';

/** Own attendance of the signed-in person: deliberately without `employeeId`. */
export class QueryMyAttendanceDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsCalendarDate('DATE_INVALID')
  from!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-08-31' })
  @IsCalendarDate('DATE_INVALID')
  to!: string;
}

export class QueryHrAttendanceDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsCalendarDate('DATE_INVALID')
  from!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-08-22' })
  @IsCalendarDate('DATE_INVALID')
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
  @IsDateString({ strict: true })
  occurredAt?: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  note?: string;
}

export class CancelHrAttendanceDto {
  /** A missing or blank reason is rejected by the service with `ATTENDANCE_NOTE_REQUIRED`. */
  @ApiProperty({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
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
  @IsDateString({ strict: true })
  startAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString({ strict: true })
  endAt!: string;
}

export class CreateHrAttendanceBreakDto extends HrAttendanceShiftBreakDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ type: String })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  note!: string;
}

export class CreateHrAttendanceShiftDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString({ strict: true })
  clockInAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString({ strict: true })
  clockOutAt!: string;

  @ApiProperty({ type: String })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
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
  @IsDateString({ strict: true })
  occurredAt?: string;

  @ApiProperty({ type: String })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  reason!: string;
}

export class AttendanceShiftSliceDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Clock-in, or the start of the day for a shift over midnight',
  })
  startAt!: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Clock-out, or the end of the day for a shift over midnight; null while running or never closed',
  })
  endAt!: Date | null;

  @ApiProperty()
  workMinutes!: number;

  @ApiProperty()
  pauseMinutes!: number;

  @ApiProperty()
  doctorMinutes!: number;

  @ApiProperty({
    description: 'The shift is still open (also before midnight)',
  })
  running!: boolean;
}

export class AttendanceDayTotalsDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-08' })
  day!: string;

  @ApiProperty({ type: [AttendanceShiftSliceDto] })
  shifts!: AttendanceShiftSliceDto[];

  @ApiProperty({ description: 'Minutes worked on this local day' })
  workMinutes!: number;

  @ApiProperty({ description: 'Minutes on break on this local day' })
  pauseMinutes!: number;

  @ApiProperty({ description: 'Minutes at the doctor on this local day' })
  doctorMinutes!: number;

  @ApiProperty({
    description: 'Minutes worked between 20:00 and 06:00 local on this day',
  })
  nightMinutes!: number;

  @ApiProperty({
    description: 'More than 6 h worked with less than 30 minutes break',
  })
  breakMissing!: boolean;

  @ApiProperty({
    description:
      'Past day whose last interval is never closed and not running any more (a shift closed later is complete)',
  })
  incomplete!: boolean;
}

export class AttendanceReportEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isActive!: boolean;
}

export class AttendanceReportContextDto {
  @ApiProperty({
    example: 'Europe/Vienna',
    description: 'Tenant time zone of the report days',
  })
  timezone!: string;

  @ApiProperty({ type: [AttendanceReportEmployeeDto] })
  employees!: AttendanceReportEmployeeDto[];
}

export class QueryAttendanceHomeSitesDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-08-01' })
  @IsCalendarDate('DATE_INVALID')
  day!: string;
}

export class AttendanceSiteDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Wien' })
  name!: string;
}

export class AttendanceHomeSiteDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  siteId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  siteName!: string | null;
}

export class AttendanceHomeSitesDto {
  @ApiProperty({
    type: [AttendanceSiteDto],
    description: 'Active sites of the tenant',
  })
  sites!: AttendanceSiteDto[];

  @ApiProperty({ type: [AttendanceHomeSiteDto] })
  employees!: AttendanceHomeSiteDto[];
}

export class AttendanceDayAbsenceDto {
  @ApiProperty({ enum: LeaveType, enumName: 'LeaveType' })
  type!: LeaveType;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Absence minutes of this day; null without a work schedule',
  })
  minutes!: number | null;
}

export class AttendanceCalendarDayDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-08' })
  day!: string;

  @ApiProperty({ type: [AttendanceDayAbsenceDto] })
  absences!: AttendanceDayAbsenceDto[];

  @ApiProperty({ type: String, nullable: true })
  holidayName!: string | null;

  @ApiProperty({
    description:
      'Scheduled working day of an active employee (no holiday, after hiring)',
  })
  expectedWork!: boolean;
}

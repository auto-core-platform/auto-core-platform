import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AttendanceEventSource,
  AttendanceEventType,
  EmployeeRole,
} from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { HR_FIELD_TOO_LONG_CONTEXT } from './hr-field-limits.js';

export const ATTENDANCE_STATES = [
  'CLOCKED_OUT',
  'CLOCKED_IN',
  'PAUSED',
  'AT_DOCTOR',
] as const;

export type AttendanceState = (typeof ATTENDANCE_STATES)[number];

export class PunchClockDto {
  @ApiProperty({ enum: AttendanceEventType, enumName: 'AttendanceEventType' })
  @IsEnum(AttendanceEventType)
  type!: AttendanceEventType;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500, HR_FIELD_TOO_LONG_CONTEXT)
  note?: string;
}

export const ATTENDANCE_CHANGE_KINDS = [
  'CHANGED',
  'CANCELLED',
  'ADDED',
] as const;

export class AttendanceChangeResponseDto {
  @ApiProperty({
    enum: ATTENDANCE_CHANGE_KINDS,
    enumName: 'AttendanceChangeKind',
  })
  kind!: (typeof ATTENDANCE_CHANGE_KINDS)[number];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Name of the person who made the change; null if unknown',
  })
  byName!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at!: Date;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  previousAt!: Date | null;

  @ApiPropertyOptional({
    enum: AttendanceEventType,
    enumName: 'AttendanceEventType',
    nullable: true,
  })
  previousType!: AttendanceEventType | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  reason!: string | null;
}

export class AttendanceEventResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ enum: AttendanceEventType, enumName: 'AttendanceEventType' })
  type!: AttendanceEventType;

  @ApiProperty({
    enum: AttendanceEventSource,
    enumName: 'AttendanceEventSource',
  })
  source!: AttendanceEventSource;

  @ApiProperty()
  occurredAt!: Date;

  @ApiPropertyOptional({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  correctsEventId!: string | null;

  @ApiProperty()
  voided!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  voidReason!: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  voidedAt!: Date | null;

  @ApiProperty()
  needsReview!: boolean;

  @ApiPropertyOptional({
    type: AttendanceChangeResponseDto,
    nullable: true,
    description:
      'Who changed, cancelled or added this punch (AUT-3008); set by the list and clock reads',
  })
  change?: AttendanceChangeResponseDto | null;
}

export class AttendanceDaySummaryDto {
  @ApiProperty({ description: 'Minutes worked (CLOCK_IN intervals)' })
  workMinutes!: number;

  @ApiProperty({ description: 'Minutes on break (PAUSE intervals)' })
  pauseMinutes!: number;

  @ApiProperty({
    description: 'Minutes at the doctor (DOCTOR intervals), shown separately',
  })
  doctorMinutes!: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Start of the running work interval when clocked in today',
  })
  runningSince!: Date | null;

  @ApiProperty({ description: 'More than 6 h worked and no break recorded' })
  breakMissing!: boolean;

  @ApiPropertyOptional({
    enum: ['FULL', 'MORNING', 'AFTERNOON'],
    nullable: true,
    description:
      'Booked absence of any type on this day; only set by the day summary of a manager',
  })
  leaveDayPart?: 'FULL' | 'MORNING' | 'AFTERNOON' | null;

  @ApiPropertyOptional({
    description: 'Absence of any type and worked time on the same day',
  })
  leaveConflict?: boolean;
}

export class ClockResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({
    enum: ATTENDANCE_STATES,
    enumName: 'AttendanceState',
  })
  state!: AttendanceState;

  @ApiPropertyOptional({ type: AttendanceEventResponseDto, nullable: true })
  lastEvent!: AttendanceEventResponseDto | null;

  @ApiProperty({ type: [AttendanceEventResponseDto] })
  todayEvents!: AttendanceEventResponseDto[];

  @ApiProperty({ type: AttendanceDaySummaryDto })
  summary!: AttendanceDaySummaryDto;

  @ApiPropertyOptional({
    description:
      'Booked vacation blocks clocking in right now (ATTENDANCE_ON_LEAVE_DAY, AUT-2685)',
  })
  leaveBlocksClockIn?: boolean;

  @ApiPropertyOptional({
    type: [AttendanceEventResponseDto],
    description:
      'Own punches changed, cancelled or added by someone in the last 31 days (AUT-3008); only set by the own clock',
  })
  ownChanges?: AttendanceEventResponseDto[];
}

export class PausedTaskDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;
}

export class PunchResponseDto {
  @ApiProperty({
    enum: ATTENDANCE_STATES,
    enumName: 'AttendanceState',
  })
  state!: AttendanceState;

  @ApiProperty({ type: AttendanceEventResponseDto })
  event!: AttendanceEventResponseDto;

  @ApiPropertyOptional({
    type: [PausedTaskDto],
    description:
      'Tasks paused because this punch closed the open labor entries.',
  })
  pausedTasks?: PausedTaskDto[];
}

export class HrMeEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  role!: EmployeeRole;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  hiredOn!: string | null;

  @ApiProperty()
  annualLeaveMinutes!: number;
}

export class HrMeResponseDto {
  @ApiProperty({ type: HrMeEmployeeDto })
  employee!: HrMeEmployeeDto;

  @ApiProperty({
    enum: ATTENDANCE_STATES,
    enumName: 'AttendanceState',
  })
  clockState!: AttendanceState;

  @ApiProperty()
  remainingLeaveMinutes!: number;

  @ApiProperty({
    description:
      'Average working minutes per workday of the applicable work schedule, 0 without one (leave is then shown in minutes); basis for showing leave minutes as days.',
    example: 480,
  })
  averageWorkdayMinutes!: number;

  @ApiProperty()
  timezone!: string;
}

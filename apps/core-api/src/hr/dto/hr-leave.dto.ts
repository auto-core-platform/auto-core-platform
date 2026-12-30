import { MyLeaveReminderDto } from './hr-leave-year-end.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  EmployeeRole,
  LeaveDayPart,
  LeaveNoticeKind,
  LeaveNoticeScope,
  LeaveRequestStatus,
  LeaveType,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateMyLeaveDto {
  @ApiProperty({
    type: String,
    format: 'date',
    example: '2026-09-01',
    description: 'Start date of leave (inclusive, YYYY-MM-DD)',
  })
  @IsDateString({ strict: true })
  startOn!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    example: '2026-09-05',
    description: 'End date of leave (inclusive, YYYY-MM-DD)',
  })
  @IsDateString({ strict: true })
  endOn!: string;

  @ApiPropertyOptional({
    enum: LeaveDayPart,
    description:
      'Part of the day for a single-day booking (half the scheduled minutes); ignored for ranges. Default FULL.',
  })
  @IsOptional()
  @IsEnum(LeaveDayPart)
  dayPart?: LeaveDayPart;

  @ApiPropertyOptional({
    type: String,
    maxLength: 500,
    example: 'Summer vacation',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateEmployeeLeaveDto extends CreateMyLeaveDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    example: 'd3b07384-d113-4a0b-8d02-861036f32e92',
    description: 'Employee ID to book leave for (OWNER/ADMIN only)',
  })
  @IsUUID()
  employeeId!: string;

  @ApiPropertyOptional({
    enum: LeaveType,
    description:
      'Kind of absence (OWNER/ADMIN only). Only VACATION reduces the leave balance.',
  })
  @IsOptional()
  @IsEnum(LeaveType)
  leaveType?: LeaveType;
}

export class UpdateLeaveRequestDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-09-02',
    description: 'New start date (inclusive, YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  startOn?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-09-06',
    description: 'New end date (inclusive, YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  endOn?: string;

  @ApiPropertyOptional({
    enum: LeaveType,
    description: 'New kind of absence; omitted keeps the current one',
  })
  @IsOptional()
  @IsEnum(LeaveType)
  leaveType?: LeaveType;

  @ApiPropertyOptional({
    enum: LeaveDayPart,
    description:
      'New part of the day for a single-day booking; ignored for ranges. Omitted keeps the current one.',
  })
  @IsOptional()
  @IsEnum(LeaveDayPart)
  dayPart?: LeaveDayPart;

  @ApiPropertyOptional({
    type: String,
    maxLength: 500,
    example: 'Rescheduled holiday',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PatchLeaveBalanceDto {
  @ApiProperty({
    type: Number,
    example: 2026,
    description: 'Calendar year for the balance',
  })
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    example: 12875,
    description:
      'Annual leave allowance minutes. For the current year this is the new annual allowance of the employee: the stored balance changes by the difference to the old one. For any other year it replaces the stored balance.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  allowanceMinutes?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    example: 2575,
    description: 'Carryover minutes from previous years',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  carryoverMinutes?: number;
}

export class QueryHrLeaveDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-08-01',
    description: 'Filter leave overlapping on/after date',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-08-31',
    description: 'Filter leave overlapping on/before date',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'Filter leave for a specific employee',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class QueryLeavePreviewDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'Employee to preview for (OWNER/ADMIN only); defaults to the linked employee',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-21' })
  @IsDateString({ strict: true })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-31' })
  @IsDateString({ strict: true })
  endOn!: string;

  @ApiPropertyOptional({
    enum: LeaveDayPart,
    description:
      'Part of the day for a single-day booking (half the scheduled minutes); ignored for ranges. Default FULL.',
  })
  @IsOptional()
  @IsEnum(LeaveDayPart)
  dayPart?: LeaveDayPart;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'Booking being edited: its minutes do not count as already booked',
  })
  @IsOptional()
  @IsUUID()
  excludeLeaveId?: string;
}

export class LeavePreviewPartDto {
  @ApiProperty({ example: 2026 })
  year!: number;

  @ApiProperty({
    example: 8,
    description: 'Days of this year part that are charged',
  })
  workdays!: number;

  @ApiProperty({ example: 3840 })
  minutesCharged!: number;

  @ApiProperty({
    example: 12000,
    description: 'Remaining leave of the year incl. hire-year proration',
  })
  remainingBeforeMinutes!: number;

  @ApiProperty({ example: 8160 })
  remainingAfterMinutes!: number;

  @ApiProperty({ example: true })
  bookable!: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Set only when the booking goes beyond the leave earned so far in the first six months (hint, never blocks).',
    example: null,
  })
  accruedMinutes!: number | null;
}

export class LeavePreviewResponseDto {
  @ApiProperty({ example: 8, description: 'Days in range that are charged' })
  workdays!: number;

  @ApiProperty({ example: 3840 })
  minutesCharged!: number;

  @ApiProperty({
    example: true,
    description:
      'False when the range has no chargeable day or a year part exceeds its remaining leave',
  })
  bookable!: boolean;

  @ApiProperty({
    type: [LeavePreviewPartDto],
    description:
      'One entry per calendar year with chargeable days (ranges over New Year are split like the booking)',
  })
  parts!: LeavePreviewPartDto[];

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'First year of the range without any holiday at the charged site: holidays then count as leave.',
    example: null,
  })
  missingHolidayYear!: number | null;
}

export class QueryMyLeaveDto {
  @ApiPropertyOptional({
    type: Number,
    minimum: 2000,
    maximum: 2100,
    example: 2026,
    description: 'Target year (defaults to current year in shop timezone)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class LeaveRequestEmployeeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: EmployeeRole })
  role!: EmployeeRole;
}

export class CancelLeaveDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: 500,
    description: 'Optional reason for the cancellation',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class LeaveRequestResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-09-01' })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-09-05' })
  endOn!: string;

  @ApiProperty({ enum: LeaveRequestStatus })
  @IsEnum(LeaveRequestStatus)
  status!: LeaveRequestStatus;

  @ApiProperty({
    enum: [...Object.values(LeaveType), 'ABSENT'],
    description:
      'Kind of absence. In the team list, roles without leave-management rights see every colleague booking as ABSENT (privacy); their own bookings keep the type.',
  })
  leaveType!: LeaveType | 'ABSENT';

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 2850,
    description:
      'Working minutes covered by the absence; deducted from the balance only for VACATION. ' +
      "Null for a colleague's booking in the team list without leave-management rights.",
  })
  minutesCharged!: number | null;

  @ApiProperty({
    enum: LeaveDayPart,
    description: 'FULL, or MORNING/AFTERNOON for a half-day booking',
  })
  dayPart!: LeaveDayPart;

  @ApiPropertyOptional({ type: String, nullable: true })
  note!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  cancelReason!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  rejectReason!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  createdByUserId!: string | null;

  @ApiPropertyOptional({ type: LeaveRequestEmployeeDto })
  employee?: LeaveRequestEmployeeDto;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class MyLeaveResponseDto {
  @ApiProperty({ example: 2026 })
  year!: number;

  @ApiProperty({ example: 12875 })
  allowanceMinutes!: number;

  @ApiProperty({ example: 0 })
  carryoverMinutes!: number;

  @ApiProperty({ example: 10025 })
  remainingMinutes!: number;

  @ApiProperty({
    example: 0,
    description: 'Minutes of open requests (already deducted from remaining)',
  })
  pendingMinutes!: number;

  @ApiProperty({
    description: 'Tenant setting: self-booked leave needs approval',
  })
  requiresApproval!: boolean;

  @ApiProperty({ type: [LeaveRequestResponseDto] })
  bookings!: LeaveRequestResponseDto[];
  @ApiPropertyOptional({ type: () => MyLeaveReminderDto, nullable: true })
  reminder?: MyLeaveReminderDto | null;
}

export class LeaveBalanceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 2026 })
  year!: number;

  @ApiProperty({
    example: 12875,
    description:
      'Stored allowance of this year. After a work schedule change it can differ from the annual allowance; do not send it back as allowanceMinutes.',
  })
  allowanceMinutes!: number;

  @ApiProperty({ example: 0 })
  carryoverMinutes!: number;

  @ApiProperty({
    example: 4300,
    description: 'Entitled + carryover - booked; negative when overdrawn',
  })
  remainingMinutes!: number;

  @ApiProperty({
    type: [String],
    example: ['LEAVE_BALANCE_NEGATIVE'],
    description: 'Non-blocking warnings, e.g. LEAVE_BALANCE_NEGATIVE',
  })
  warnings!: string[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class RejectLeaveDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class LeaveSettingsDto {
  @ApiProperty({ description: 'Self-booked leave needs OWNER/ADMIN approval' })
  @IsBoolean()
  requiresApproval!: boolean;
}

export class LeaveNoticeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  leaveRequestId!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiPropertyOptional({ type: String })
  employeeName?: string;

  @ApiProperty({ enum: LeaveNoticeScope })
  scope!: LeaveNoticeScope;

  @ApiProperty({ enum: LeaveNoticeKind })
  kind!: LeaveNoticeKind;

  @ApiProperty({ type: String, format: 'date', example: '2026-09-01' })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-09-05' })
  endOn!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty()
  createdAt!: Date;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { ATTENDANCE_HINT_KINDS } from '../hr-attendance-hints.js';
import type { AttendanceHintKind } from '../hr-attendance-hints.js';

const WEEK_MINUTES = 7 * 24 * 60;

/** One limit in minutes; `null` = not checked. */
function Limit(max: number, min = 1) {
  return (target: object, key: string) => {
    ApiProperty({ type: Number, nullable: true })(target, key);
    ValidateIf((_, value) => value !== null)(target, key);
    IsInt()(target, key);
    Min(min)(target, key);
    Max(max)(target, key);
  };
}

export class AttendanceRuleProfileDto {
  @Limit(24 * 60)
  dailyMaxMinutes!: number | null;

  @Limit(WEEK_MINUTES)
  weeklyMaxMinutes!: number | null;

  @Limit(WEEK_MINUTES)
  averageMaxMinutes!: number | null;

  @Limit(52)
  averageWeeks!: number | null;

  @Limit(48 * 60)
  restMinMinutes!: number | null;

  @Limit(24 * 60, 0)
  breakAfterMinutes!: number | null;

  @Limit(24 * 60)
  breakMinMinutes!: number | null;

  @Limit(24 * 60, 0)
  longBreakAfterMinutes!: number | null;

  @Limit(24 * 60)
  longBreakMinMinutes!: number | null;
}

export class AttendanceYouthEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: '18th birthday; null removes the youth profile',
  })
  @ValidateIf((_, value) => value !== null)
  @IsCalendarDate('DATE_INVALID')
  youthUntil!: string | null;
}

export class UpdateAttendanceRulesDto {
  @ApiPropertyOptional({
    type: AttendanceRuleProfileDto,
    nullable: true,
    description: 'null = country default',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttendanceRuleProfileDto)
  adult?: AttendanceRuleProfileDto | null;

  @ApiPropertyOptional({
    type: AttendanceRuleProfileDto,
    nullable: true,
    description: 'null = country default',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AttendanceRuleProfileDto)
  youth?: AttendanceRuleProfileDto | null;

  @ApiPropertyOptional({ type: [AttendanceYouthEmployeeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AttendanceYouthEmployeeDto)
  youthEmployees?: AttendanceYouthEmployeeDto[];
}

export class AttendanceRulesResponseDto {
  @ApiProperty({ example: 'AT' })
  country!: string;

  @ApiProperty({ type: AttendanceRuleProfileDto })
  adult!: AttendanceRuleProfileDto;

  @ApiProperty({ type: AttendanceRuleProfileDto })
  youth!: AttendanceRuleProfileDto;

  @ApiProperty({ type: AttendanceRuleProfileDto })
  adultDefault!: AttendanceRuleProfileDto;

  @ApiProperty({ type: AttendanceRuleProfileDto })
  youthDefault!: AttendanceRuleProfileDto;

  @ApiProperty({ type: [AttendanceYouthEmployeeDto] })
  youthEmployees!: AttendanceYouthEmployeeDto[];
}

export class AttendanceHintDto {
  @ApiProperty({ enum: ATTENDANCE_HINT_KINDS })
  kind!: AttendanceHintKind;

  @ApiProperty({ type: String, format: 'date' })
  day!: string;

  @ApiProperty()
  actualMinutes!: number;

  @ApiProperty()
  limitMinutes!: number;

  @ApiProperty({ type: Number, nullable: true })
  weeks!: number | null;
}

export class AttendanceWeekDto {
  @ApiProperty({ type: String, format: 'date' })
  weekStart!: string;

  @ApiProperty()
  workMinutes!: number;

  @ApiProperty({ type: Number, nullable: true })
  averageMinutes!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  averageWeeks!: number | null;
}

export class AttendanceEmployeeHintsDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ type: [AttendanceHintDto] })
  hints!: AttendanceHintDto[];

  @ApiProperty({ type: [AttendanceWeekDto] })
  weeks!: AttendanceWeekDto[];
}

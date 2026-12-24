import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class EmployeeWorkScheduleDayDto {
  @ApiProperty({ minimum: 1, maximum: 7, example: 1 })
  @IsInt()
  @Min(1)
  @Max(7)
  weekday!: number;

  @ApiProperty({ example: true })
  @IsBoolean()
  isWorking!: boolean;

  @ApiProperty({ type: String, nullable: true, example: '07:30' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(TIME_PATTERN)
  startTime!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '17:00' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(TIME_PATTERN)
  endTime!: string | null;

  @ApiProperty({ minimum: 0, example: 0 })
  @IsInt()
  @Min(0)
  breakMinutes!: number;
}

abstract class EmployeeWorkScheduleDaysDto {
  @ApiProperty({
    type: [EmployeeWorkScheduleDayDto],
    minItems: 7,
    maxItems: 7,
  })
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => EmployeeWorkScheduleDayDto)
  days!: EmployeeWorkScheduleDayDto[];
}

export class CreateEmployeeWorkScheduleDto extends EmployeeWorkScheduleDaysDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Site this schedule version applies to.',
  })
  @IsUUID()
  siteId!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    example: '2026-09-01',
    description: 'First date this schedule version applies.',
  })
  @IsDateString({ strict: true })
  @Matches(DATE_ONLY_PATTERN)
  effectiveFrom!: string;
}

export class UpdateEmployeeWorkScheduleDto extends EmployeeWorkScheduleDaysDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Assign this schedule version to a site.',
  })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'New start date. Only a version that has not started yet may change it.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DATE_ONLY_PATTERN)
  effectiveFrom?: string;
}

export class EmployeeWorkScheduleDayResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ minimum: 1, maximum: 7 })
  weekday!: number;

  @ApiProperty()
  isWorking!: boolean;

  @ApiProperty({ type: String, nullable: true })
  startTime!: string | null;

  @ApiProperty({ type: String, nullable: true })
  endTime!: string | null;

  @ApiProperty()
  breakMinutes!: number;
}

export class EmployeeWorkScheduleVersionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date' })
  effectiveFrom!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  siteId!: string | null;

  @ApiProperty({ type: [EmployeeWorkScheduleDayResponseDto] })
  days!: EmployeeWorkScheduleDayResponseDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class EmployeeWorkScheduleResponseDto {
  @ApiProperty({
    type: EmployeeWorkScheduleVersionResponseDto,
    nullable: true,
  })
  current!: EmployeeWorkScheduleVersionResponseDto | null;

  @ApiProperty({ type: [EmployeeWorkScheduleVersionResponseDto] })
  history!: EmployeeWorkScheduleVersionResponseDto[];
}

export class WorkScheduleLeavePreviewResponseDto {
  @ApiProperty({
    description:
      'True when the new version is already in effect and rescales the open leave.',
  })
  applies!: boolean;

  @ApiProperty({
    description:
      'True for a future-dated version that changes the weekly minutes; it cannot be saved yet.',
  })
  blocked!: boolean;

  @ApiProperty({
    description:
      'True when saving is refused because a neighbouring version has other weekly minutes.',
  })
  neighbourConflict!: boolean;

  @ApiProperty({ description: 'Open leave before the change, in minutes.' })
  remainingBeforeMinutes!: number;

  @ApiProperty({ description: 'Open leave after the change, in minutes.' })
  remainingAfterMinutes!: number;

  @ApiProperty({ description: 'Average workday of the current version.' })
  averageBeforeMinutes!: number;

  @ApiProperty({ description: 'Average workday of the new version.' })
  averageAfterMinutes!: number;
}

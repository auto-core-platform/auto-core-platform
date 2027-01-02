import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

export const PLANNER_SLOTS_MIN_DURATION_MINUTES = 15;
export const PLANNER_SLOTS_MAX_DURATION_MINUTES = 12 * 60;
export const PLANNER_SLOTS_DEFAULT_LIMIT = 5;
export const PLANNER_SLOTS_MAX_LIMIT = 10;
export const PLANNER_SLOTS_TIMES_OF_DAY = ['morning', 'afternoon'] as const;
export type PlannerSlotsTimeOfDay = (typeof PLANNER_SLOTS_TIMES_OF_DAY)[number];

export class PlannerSlotsQueryDto {
  @ApiProperty({
    minimum: PLANNER_SLOTS_MIN_DURATION_MINUTES,
    maximum: PLANNER_SLOTS_MAX_DURATION_MINUTES,
    description: 'Wanted slot length. Rounded up to the site slot grid.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(PLANNER_SLOTS_MIN_DURATION_MINUTES)
  @Max(PLANNER_SLOTS_MAX_DURATION_MINUTES)
  durationMinutes!: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description:
      'First local day to search (site timezone). Defaults to today; slots in the past are never returned.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'fromDate must be YYYY-MM-DD' })
  fromDate?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  bayId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The order the slot is for. A remote order without early start gets no proposal inside its withdrawal period.',
  })
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional({
    enum: ['true', 'false'],
    description:
      'Also propose windows over several working days when the duration exceeds the longest working day.',
  })
  @IsOptional()
  @IsIn(['true', 'false'])
  multiDay?: 'true' | 'false';

  @ApiPropertyOptional({
    minimum: 1,
    maximum: PLANNER_SLOTS_MAX_LIMIT,
    default: PLANNER_SLOTS_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PLANNER_SLOTS_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    enum: PLANNER_SLOTS_TIMES_OF_DAY,
    description: 'Start before (morning) or from (afternoon) 12:00 site time.',
  })
  @IsOptional()
  @IsIn(PLANNER_SLOTS_TIMES_OF_DAY)
  timeOfDay?: PlannerSlotsTimeOfDay;

  @ApiPropertyOptional({
    description:
      'Wanted weekdays, comma separated, 1 = Monday to 7 = Sunday (site timezone).',
    example: '3,5',
  })
  @IsOptional()
  @Matches(/^[1-7](,[1-7])*$/, {
    message: 'weekdays must be 1-7, comma separated',
  })
  weekdays?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Only proposals that start after this one (next page).',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  // A calendar date-time only: week and ordinal dates are ISO 8601 too, but `Date` cannot read them.
  @Matches(/^\d{4}-\d{2}-\d{2}T/, { message: 'after must be a date-time' })
  after?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: PLANNER_SLOTS_MAX_LIMIT,
    description: 'Most proposals per day. Without it a day is not capped.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PLANNER_SLOTS_MAX_LIMIT)
  maxPerDay?: number;
}

export class PlannerFreeSlotDto {
  @ApiProperty({ format: 'uuid' })
  bayId!: string;

  @ApiProperty()
  bayName!: string;

  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;
}

export class PlannerSlotsResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({
    description: 'Searched length after rounding to the slot grid.',
  })
  durationMinutes!: number;

  @ApiProperty({
    description:
      'Working minutes (without the break) of the longest day in the searched weeks; a longer duration fits no single day.',
  })
  workdayMinutes!: number;

  @ApiProperty({ type: [PlannerFreeSlotDto] })
  slots!: PlannerFreeSlotDto[];

  @ApiProperty({ description: 'More proposals follow after the last one.' })
  hasMore!: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description:
      'AUT-4239: set when the search starts here because the withdrawal period of the order still runs.',
  })
  earliestStartDate?: string;
}

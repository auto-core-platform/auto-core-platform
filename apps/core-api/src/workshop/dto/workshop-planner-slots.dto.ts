import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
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
}

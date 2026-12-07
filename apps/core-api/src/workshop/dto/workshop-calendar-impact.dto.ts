import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { HH_MM } from '../workshop-hours.defaults.js';
import { WorkshopOpeningHourDto } from './workshop-settings.dto.js';

export const CALENDAR_IMPACT_CONFLICT_REASONS = [
  'CLOSED',
  'OUTSIDE_HOURS',
] as const;
export type CalendarImpactConflictReason =
  (typeof CALENDAR_IMPACT_CONFLICT_REASONS)[number];

export class CalendarImpactHolidayDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing holiday that this change replaces.',
  })
  @IsOptional()
  @IsUUID()
  holidayId?: string;

  @ApiProperty({ example: '2026-12-07' })
  @IsDateString()
  observedOn!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  repeatsAnnually?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isClosed?: boolean;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  openTime?: string;

  @ApiPropertyOptional({ example: '12:00' })
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  closeTime?: string;
}

export class CalendarImpactRequestDto {
  @ApiPropertyOptional({ type: CalendarImpactHolidayDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CalendarImpactHolidayDto)
  holiday?: CalendarImpactHolidayDto;

  @ApiPropertyOptional({ type: [WorkshopOpeningHourDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WorkshopOpeningHourDto)
  openingHours?: WorkshopOpeningHourDto[];
}

export class CalendarImpactConflictDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: 'WO-2026-0010' })
  orderNumber!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  customerName!: string | null;

  @ApiProperty({ format: 'date-time' })
  scheduledStartAt!: string;

  @ApiProperty({ format: 'date-time' })
  scheduledEndAt!: string;

  @ApiProperty({
    enum: CALENDAR_IMPACT_CONFLICT_REASONS,
    enumName: 'CalendarImpactConflictReason',
  })
  reason!: CalendarImpactConflictReason;
}

export class CalendarImpactResponseDto {
  @ApiProperty({ description: 'Number of affected appointments.' })
  total!: number;

  @ApiProperty({ type: [CalendarImpactConflictDto] })
  conflicts!: CalendarImpactConflictDto[];
}

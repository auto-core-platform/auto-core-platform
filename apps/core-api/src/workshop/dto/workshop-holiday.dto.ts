import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { HH_MM } from '../workshop-hours.defaults.js';
import { WorkshopHolidaySource } from '@prisma/client';

const HOLIDAY_NAME_MAX_LENGTH = 120;

const HOLIDAY_TEXT_ERROR_CODES = {
  summary: 'WORKSHOP_HOLIDAY_VALIDATION_FAILED',
  blank: 'WORKSHOP_HOLIDAY_FIELD_BLANK',
  tooLong: 'WORKSHOP_HOLIDAY_FIELD_TOO_LONG',
};

export class WorkshopHolidayDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '2026-12-24' })
  observedOn!: string;

  @ApiPropertyOptional({
    example: '2028-02-29',
    description:
      'Stored date of a yearly holiday; observedOn is its occurrence in the requested range.',
  })
  originalDate?: string;

  @ApiProperty()
  repeatsAnnually!: boolean;

  @ApiProperty()
  isClosed!: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  openTime!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  closeTime!: string | null;

  @ApiProperty({
    enum: WorkshopHolidaySource,
    enumName: 'WorkshopHolidaySource',
  })
  source!: WorkshopHolidaySource;
}

export class CreateWorkshopHolidayDto {
  @ApiProperty({ maxLength: HOLIDAY_NAME_MAX_LENGTH })
  @TrimmedNonEmptyString(HOLIDAY_NAME_MAX_LENGTH, HOLIDAY_TEXT_ERROR_CODES)
  name!: string;

  @ApiProperty({ example: '2026-12-24' })
  @IsCalendarDate('DATE_INVALID')
  observedOn!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  repeatsAnnually?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isClosed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  openTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  closeTime?: string;
}

export class UpdateWorkshopHolidayDto {
  @ApiPropertyOptional({ maxLength: HOLIDAY_NAME_MAX_LENGTH })
  @IsOptional()
  @TrimmedNonEmptyString(HOLIDAY_NAME_MAX_LENGTH, HOLIDAY_TEXT_ERROR_CODES)
  name?: string;

  @ApiPropertyOptional({ example: '2026-12-24' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  observedOn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  repeatsAnnually?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isClosed?: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  openTime?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  @Matches(HH_MM)
  closeTime?: string | null;
}

export class WorkshopHolidayListResponseDto {
  @ApiProperty({ type: [WorkshopHolidayDto] })
  data!: WorkshopHolidayDto[];
}

export class ListWorkshopHolidaysQueryDto {
  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  from?: string;

  @ApiPropertyOptional({ example: '2027-12-31' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  to?: string;
}

export class ImportWorkshopHolidaysDto {
  @ApiPropertyOptional({ example: 'AT' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryIsoCode?: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  subdivisionCode?: string | null;
}

export class HolidayLeaveRecalcDto {
  @ApiProperty({
    description: 'Active vacation bookings re-charged after the change',
  })
  recalculatedLeaves!: number;

  @ApiProperty({
    description: 'Net minutes given back to leave balances (negative: charged)',
  })
  refundedMinutes!: number;

  @ApiProperty({ description: 'Bookings that could not be re-charged' })
  skippedLeaves!: number;
}

export class ImportWorkshopHolidaysResponseDto extends HolidayLeaveRecalcDto {
  @ApiProperty({ description: 'Newly added public holidays' })
  imported!: number;

  @ApiProperty({
    description: 'Future imported holidays of another country or region',
  })
  removed!: number;

  @ApiProperty()
  skipped!: number;

  @ApiProperty()
  yearFrom!: number;

  @ApiProperty()
  yearTo!: number;
}

export class CreateWorkshopHolidayResponseDto extends WorkshopHolidayDto {
  @ApiProperty({ type: HolidayLeaveRecalcDto })
  leaveRecalc!: HolidayLeaveRecalcDto;
}

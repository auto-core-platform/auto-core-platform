import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';
import { HH_MM } from '../workshop-hours.defaults.js';
import { WorkshopHolidaySource } from '@prisma/client';

export class WorkshopHolidayDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '2026-12-24' })
  observedOn!: string;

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
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ example: '2026-12-24' })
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
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional({ example: '2026-12-24' })
  @IsOptional()
  @IsDateString()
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
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2027-12-31' })
  @IsOptional()
  @IsDateString()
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
  @ApiProperty()
  imported!: number;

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

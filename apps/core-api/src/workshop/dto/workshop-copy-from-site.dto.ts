import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { HolidayLeaveRecalcDto } from './workshop-holiday.dto.js';

export class CopyFromSiteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sourceSiteId!: string;
}

export class CopyHolidaysFromSiteResponseDto extends HolidayLeaveRecalcDto {
  @ApiProperty()
  copied!: number;

  @ApiProperty()
  skipped!: number;
}

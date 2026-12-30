import { ApiPropertyOptional } from '@nestjs/swagger';
import { TyreSeason, TyreSetStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import {
  TYRE_SET_CONDITIONS,
  type TyreSetCondition,
} from '../tyre-set-condition.js';
import { TYRE_SET_LIST_SORT_FIELDS } from '../tyre-set-list.sort.js';

export class TyreSetListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vehicleSearch?: string;

  @ApiPropertyOptional({
    description:
      'Free text: set number (TS-000042), label, bin, rack code, brand/model, plate/VIN or customer name.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ enum: TyreSeason, enumName: 'TyreSeason' })
  @IsOptional()
  @IsEnum(TyreSeason)
  season?: TyreSeason;

  @ApiPropertyOptional({ enum: TyreSetStatus, enumName: 'TyreSetStatus' })
  @IsOptional()
  @IsEnum(TyreSetStatus)
  status?: TyreSetStatus;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  dueFrom?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  dueTo?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Stored sets whose storage fee is not billed for the current season (needs a configured fee).',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  feeOpen?: boolean;

  @ApiPropertyOptional({
    enum: TYRE_SET_CONDITIONS,
    description:
      'Sets whose tread is too low or whose tyres are too old (AUT-4196); disposed sets never match.',
  })
  @IsOptional()
  @IsIn(TYRE_SET_CONDITIONS)
  condition?: TyreSetCondition;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @ApiPropertyOptional({ enum: TYRE_SET_LIST_SORT_FIELDS })
  @IsOptional()
  @IsIn(TYRE_SET_LIST_SORT_FIELDS)
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({ enum: ['offset', 'cursor'] })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    description:
      'Opaque cursor from meta.nextCursor of the previous cursor page',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Cursor mode only. Default 50, maximum 100.',
  })
  @IsOptional()
  @IsString()
  limit?: string;
}

import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { VehicleResponseDto } from './vehicle-response.dto.js';
import type { PickerlDueStatus } from '../pickerl/compute-pickerl-due.js';

export class PickerlDueListQueryDto {
  @ApiProperty({ required: false, enum: [30, 60, 90] })
  @IsOptional()
  @Type(() => Number)
  @IsIn([30, 60, 90])
  window?: 30 | 60 | 90;

  @ApiProperty({
    required: false,
    enum: ['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN'],
  })
  @IsOptional()
  @IsIn(['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN'])
  status?: PickerlDueStatus;

  @ApiProperty({
    required: false,
    enum: ['true'],
    description:
      'Leaves out vehicles without Pickerl data (UNKNOWN) when no status filter is set.',
  })
  @IsOptional()
  @IsIn(['true'])
  exclude_unknown?: 'true';

  @ApiProperty({
    required: false,
    enum: ['yes', 'no', 'older_than', 'no_answer', 'declined'],
  })
  @IsOptional()
  @IsIn(['yes', 'no', 'older_than', 'no_answer', 'declined'])
  contacted?: 'yes' | 'no' | 'older_than' | 'no_answer' | 'declined';

  @ApiProperty({
    required: false,
    enum: ['only'],
    description:
      'Without it hidden vehicles are left out. "only" lists just the hidden ones.',
  })
  @IsOptional()
  @IsIn(['only'])
  hidden?: 'only';

  @ApiProperty({ required: false, minimum: 1, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  contactedDays?: number;

  @ApiProperty({
    required: false,
    maxLength: 100,
    description:
      'Searches all matches: plate (normalised), VIN, customer name, phone, email.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiProperty({ required: false, minimum: 1, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({
    required: false,
    minimum: 1,
    maximum: 50,
    description: 'Larger values are clamped to 50.',
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class PickerlDueListExportQueryDto {
  @ApiProperty({ required: false, enum: [30, 60, 90] })
  @IsOptional()
  @Type(() => Number)
  @IsIn([30, 60, 90])
  window?: 30 | 60 | 90;

  @ApiProperty({
    required: false,
    enum: ['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN'],
  })
  @IsOptional()
  @IsIn(['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN'])
  status?: PickerlDueStatus;

  @ApiProperty({
    required: false,
    enum: ['true'],
    description:
      'Leaves out vehicles without Pickerl data (UNKNOWN) when no status filter is set.',
  })
  @IsOptional()
  @IsIn(['true'])
  exclude_unknown?: 'true';

  @ApiProperty({
    required: false,
    enum: ['yes', 'no', 'older_than', 'no_answer', 'declined'],
  })
  @IsOptional()
  @IsIn(['yes', 'no', 'older_than', 'no_answer', 'declined'])
  contacted?: 'yes' | 'no' | 'older_than' | 'no_answer' | 'declined';

  @ApiProperty({ required: false, minimum: 1, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  contactedDays?: number;

  @ApiProperty({
    required: false,
    maxLength: 100,
    description:
      'Searches all matches: plate (normalised), VIN, customer name, phone, email.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class PickerlDuePaginatedResponseDto {
  @ApiProperty({ type: [VehicleResponseDto] })
  data!: VehicleResponseDto[];

  @ApiProperty()
  meta!: PaginationMetaDto;
}

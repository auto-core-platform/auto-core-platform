import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import {
  LOCATION_CODE_MAX_LENGTH,
  LOCATION_NAME_MAX_LENGTH,
} from './create-location.dto.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { LocationType } from '@prisma/client';

export class UpdateLocationDto {
  @IsOptional()
  @TrimmedNonEmptyString(LOCATION_NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @TrimmedNonEmptyString(LOCATION_CODE_MAX_LENGTH)
  code?: string;

  @IsEnum(LocationType)
  @IsOptional()
  type?: LocationType;

  @IsUUID()
  @IsOptional()
  parentId?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

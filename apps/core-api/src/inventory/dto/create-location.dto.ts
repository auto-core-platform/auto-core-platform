import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { LocationType } from '@prisma/client';

export const LOCATION_NAME_MAX_LENGTH = 200;
export const LOCATION_CODE_MAX_LENGTH = 50;

export class CreateLocationDto {
  @TrimmedNonEmptyString(LOCATION_NAME_MAX_LENGTH)
  name!: string;

  @TrimmedNonEmptyString(LOCATION_CODE_MAX_LENGTH)
  code!: string;

  @IsEnum(LocationType)
  type!: LocationType;

  @IsUUID()
  @IsOptional()
  parentId?: string;
}

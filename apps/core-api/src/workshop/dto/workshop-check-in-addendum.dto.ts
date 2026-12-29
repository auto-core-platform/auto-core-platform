import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION } from '../workshop-check-in-acknowledgement.js';
import {
  CHECK_IN_MAX_ADDENDUM_PHOTOS,
  CHECK_IN_MAX_NOTES_LENGTH,
  CHECK_IN_MAX_SIGNED_BY_NAME_LENGTH,
} from '../workshop-check-in.rules.js';
import {
  CHECK_IN_DAMAGE_TYPE_VALUES,
  CHECK_IN_ZONE_IDS,
} from '../workshop-check-in-zones.js';

/** Multipart text fields; the files are `photos` and, when the customer signs, `signature`. */
export class CreateWorkshopCheckInAddendumDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ minLength: 1, maxLength: CHECK_IN_MAX_NOTES_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(CHECK_IN_MAX_NOTES_LENGTH)
  text!: string;

  @ApiPropertyOptional({ enum: [...CHECK_IN_ZONE_IDS] })
  @IsOptional()
  @IsIn([...CHECK_IN_ZONE_IDS])
  zone_id?: string;

  @ApiPropertyOptional({ enum: [...CHECK_IN_DAMAGE_TYPE_VALUES] })
  @IsOptional()
  @IsIn([...CHECK_IN_DAMAGE_TYPE_VALUES])
  damage_type?: string;

  @ApiPropertyOptional({ maxLength: CHECK_IN_MAX_SIGNED_BY_NAME_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(CHECK_IN_MAX_SIGNED_BY_NAME_LENGTH)
  signed_by_name?: string;

  @ApiPropertyOptional({ example: CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION })
  @IsOptional()
  @IsIn([CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION])
  acknowledgement_version?: string;

  @ApiProperty({ enum: ['de', 'en'] })
  @IsIn(['de', 'en'])
  acknowledgement_locale!: 'de' | 'en';
}

export class CreateWorkshopCheckInAddendumBodyDto extends CreateWorkshopCheckInAddendumDto {
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    maxItems: CHECK_IN_MAX_ADDENDUM_PHOTOS,
  })
  photos?: unknown[];

  @ApiPropertyOptional({ type: 'string', format: 'binary' })
  signature?: unknown;
}

export class WorkshopCheckInAddendumDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  text!: string;

  @ApiProperty({ type: String, nullable: true })
  zone_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  damage_type!: string | null;

  @ApiProperty({ format: 'date-time' })
  created_at!: string;

  @ApiProperty()
  created_by_name!: string;

  /** Null: added without the customer's signature. */
  @ApiProperty({ type: String, nullable: true })
  signed_by_name!: string | null;

  @ApiProperty({ type: [String], description: 'Short-lived photo URLs.' })
  photo_urls!: string[];
}

export class WorkshopCheckInAddendumListDto {
  @ApiProperty({ type: [WorkshopCheckInAddendumDto] })
  data!: WorkshopCheckInAddendumDto[];
}

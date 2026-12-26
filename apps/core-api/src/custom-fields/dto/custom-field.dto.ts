import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomFieldEntity, CustomFieldType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_CUSTOM_FIELD_KEY_LENGTH,
  MAX_CUSTOM_FIELD_LABEL_LENGTH,
  MAX_CUSTOM_FIELD_PURPOSE_LENGTH,
  MAX_CUSTOM_FIELD_REORDER_IDS,
  MAX_CUSTOM_FIELD_SELECT_OPTIONS,
  MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH,
} from '../custom-fields.constants.js';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class ListCustomFieldDefinitionsQueryDto {
  @ApiPropertyOptional({
    enum: CustomFieldEntity,
    enumName: 'CustomFieldEntity',
  })
  @IsOptional()
  @IsEnum(CustomFieldEntity)
  entity?: CustomFieldEntity;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeArchived?: boolean;
}

export class CreateCustomFieldDefinitionDto {
  @ApiProperty({ enum: CustomFieldEntity, enumName: 'CustomFieldEntity' })
  @IsEnum(CustomFieldEntity)
  entity!: CustomFieldEntity;

  @ApiPropertyOptional({
    maxLength: MAX_CUSTOM_FIELD_KEY_LENGTH,
    description: 'Slug key; derived from label when omitted.',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MaxLength(MAX_CUSTOM_FIELD_KEY_LENGTH)
  key?: string;

  @ApiProperty({ maxLength: MAX_CUSTOM_FIELD_LABEL_LENGTH })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CUSTOM_FIELD_LABEL_LENGTH)
  label!: string;

  @ApiProperty({ enum: CustomFieldType, enumName: 'CustomFieldType' })
  @IsEnum(CustomFieldType)
  type!: CustomFieldType;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_CUSTOM_FIELD_SELECT_OPTIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUSTOM_FIELD_SELECT_OPTIONS)
  @IsString({ each: true })
  options?: string[];

  @ApiProperty({ maxLength: MAX_CUSTOM_FIELD_PURPOSE_LENGTH })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MaxLength(MAX_CUSTOM_FIELD_PURPOSE_LENGTH)
  purpose!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  personal_data?: boolean;

  @ApiPropertyOptional({ maxLength: 64, default: 'PARENT_OBJECT' })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MaxLength(64)
  retention_class?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  searchable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  show_as_column?: boolean;

  @ApiPropertyOptional({
    description:
      'Explicit confirmation that no GDPR Art. 9 special-category data will be stored.',
  })
  @IsOptional()
  @IsBoolean()
  confirmNoArt9?: boolean;
}

export class CustomFieldOptionReplacementDto {
  @ApiProperty({
    description: 'Removed option whose stored values move.',
    maxLength: MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH)
  from!: string;

  @ApiProperty({
    description: 'One of the new options.',
    maxLength: MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CUSTOM_FIELD_SELECT_OPTION_LENGTH)
  to!: string;
}

export class UpdateCustomFieldDefinitionDto {
  @ApiPropertyOptional({ maxLength: MAX_CUSTOM_FIELD_LABEL_LENGTH })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CUSTOM_FIELD_LABEL_LENGTH)
  label?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_CUSTOM_FIELD_SELECT_OPTIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUSTOM_FIELD_SELECT_OPTIONS)
  @IsString({ each: true })
  options?: string[];

  @ApiPropertyOptional({
    type: [CustomFieldOptionReplacementDto],
    description:
      'Removed SELECT options whose stored values are converted, in batches: while the response still lists a `from` option, send the same update again. Removed options without an entry stay visible on the records.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CUSTOM_FIELD_SELECT_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => CustomFieldOptionReplacementDto)
  option_replacements?: CustomFieldOptionReplacementDto[];

  @ApiPropertyOptional({ maxLength: MAX_CUSTOM_FIELD_PURPOSE_LENGTH })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CUSTOM_FIELD_PURPOSE_LENGTH)
  purpose?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  personal_data?: boolean;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MaxLength(64)
  retention_class?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  searchable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  show_as_column?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  confirmNoArt9?: boolean;
}

export class ReorderCustomFieldDefinitionsDto {
  @ApiProperty({ enum: CustomFieldEntity, enumName: 'CustomFieldEntity' })
  @IsEnum(CustomFieldEntity)
  entity!: CustomFieldEntity;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @ArrayMaxSize(MAX_CUSTOM_FIELD_REORDER_IDS)
  @IsUUID('4', { each: true })
  orderedIds!: string[];
}

export class CustomFieldDefinitionResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: CustomFieldEntity, enumName: 'CustomFieldEntity' })
  entity!: CustomFieldEntity;

  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ enum: CustomFieldType, enumName: 'CustomFieldType' })
  type!: CustomFieldType;

  @ApiPropertyOptional({ type: [String], nullable: true })
  options?: string[] | null;

  @ApiPropertyOptional({ type: [String], nullable: true })
  retired_options?: string[] | null;

  @ApiProperty()
  purpose!: string;

  @ApiProperty()
  personal_data!: boolean;

  @ApiProperty()
  retention_class!: string;

  @ApiProperty()
  archived!: boolean;

  @ApiProperty()
  searchable!: boolean;

  @ApiProperty()
  show_as_column!: boolean;

  @ApiProperty({
    description:
      'The key is reserved by the system: values are no longer saved, create a replacement field.',
  })
  reserved_key!: boolean;

  @ApiProperty()
  sort_order!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class CustomFieldValueUsageDto {
  @ApiProperty()
  value!: string;

  @ApiProperty()
  count!: number;
}

export class CustomFieldUsageResponseDto {
  @ApiProperty()
  total!: number;

  @ApiProperty({ type: [CustomFieldValueUsageDto] })
  values!: CustomFieldValueUsageDto[];
}

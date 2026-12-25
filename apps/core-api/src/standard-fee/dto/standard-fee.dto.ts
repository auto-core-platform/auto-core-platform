import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { StandardFeeChargeBasis } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  STANDARD_FEE_TRIGGER_KINDS,
  type StandardFeeTriggerKind,
} from '../standard-fee.types.js';

export class StandardFeeTriggerDto {
  @ApiProperty({ enum: STANDARD_FEE_TRIGGER_KINDS })
  @IsEnum(STANDARD_FEE_TRIGGER_KINDS)
  kind!: StandardFeeTriggerKind;

  @ApiProperty({
    description:
      'Labor operation, labor category, part or revenue group id of the trigger.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  refId!: string;
}

export class StandardFeeSiteSettingDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  siteId!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Own net price of the site; null keeps the company price.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999)
  netPrice?: number | null;

  @ApiProperty({ description: 'The fee is switched off at this site.' })
  @IsBoolean()
  disabled!: boolean;
}

export class CreateStandardFeeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ maxLength: 120 })
  @TrimmedNonEmptyString(120)
  name!: string;

  @ApiProperty({ minimum: 0 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999)
  netPrice!: number;

  @ApiProperty({ description: 'VAT rate in percent of the company country.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate!: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(2147483647)
  revenueGroupId?: number | null;

  @ApiProperty({ enum: StandardFeeChargeBasis })
  @IsEnum(StandardFeeChargeBasis)
  chargeBasis!: StandardFeeChargeBasis;

  @ApiPropertyOptional({ type: [StandardFeeTriggerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StandardFeeTriggerDto)
  triggers?: StandardFeeTriggerDto[];

  @ApiPropertyOptional({ type: [StandardFeeSiteSettingDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => StandardFeeSiteSettingDto)
  siteSettings?: StandardFeeSiteSettingDto[];

  @ApiPropertyOptional({ description: 'False hides the fee.' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class StandardFeeTriggerResponseDto extends StandardFeeTriggerDto {
  @ApiProperty()
  label!: string;
}

export class StandardFeeResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() legalEntityId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() netPrice!: number;
  @ApiProperty() taxRate!: number;
  @ApiProperty({ type: Number, nullable: true })
  revenueGroupId!: number | null;
  @ApiProperty({ enum: StandardFeeChargeBasis })
  chargeBasis!: StandardFeeChargeBasis;
  @ApiProperty({ type: [StandardFeeTriggerResponseDto] })
  triggers!: StandardFeeTriggerResponseDto[];
  @ApiProperty({ type: [StandardFeeSiteSettingDto] })
  siteSettings!: StandardFeeSiteSettingDto[];
  @ApiProperty() isActive!: boolean;
}

export class AvailableStandardFeeDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Net price at the active site.' })
  netPrice!: number;
  @ApiProperty() taxRate!: number;
}

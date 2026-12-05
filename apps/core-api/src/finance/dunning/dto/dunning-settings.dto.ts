import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_DUNNING_LEVEL } from '../dunning.constants.js';

const MAX_TEXT_LENGTH = 2000;
const MAX_AMOUNT = 100000;

export class DunningLevelInputDto {
  @ApiProperty({ minimum: 0, maximum: MAX_DUNNING_LEVEL })
  @IsInt()
  @Min(0)
  @Max(MAX_DUNNING_LEVEL)
  level!: number;

  @ApiProperty({ description: 'Days after the invoice due date (cumulative).' })
  @IsInt()
  @Min(0)
  @Max(365)
  days_after_due!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(90)
  payment_deadline_days!: number;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  min_amount!: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  fee_amount_private?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  postage_amount_private?: number | null;

  @ApiPropertyOptional({
    description: 'Required (true) when fee_amount_private is greater than 0.',
  })
  @IsOptional()
  @IsBoolean()
  consumer_fee_agb_confirmed?: boolean;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  fee_amount_company?: number | null;

  @ApiProperty()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  text_de!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  text_en!: string;
}

export class UpdateDunningSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  b2b_flat_fee_enabled?: boolean;

  @ApiProperty({ type: [DunningLevelInputDto] })
  @ValidateNested({ each: true })
  @Type(() => DunningLevelInputDto)
  @ArrayMinSize(2)
  @ArrayMaxSize(MAX_DUNNING_LEVEL + 1)
  levels!: DunningLevelInputDto[];
}

export class DunningLevelResponseDto {
  @ApiProperty()
  level!: number;

  @ApiProperty()
  days_after_due!: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Derived: days since the previous level (null for level 0).',
  })
  days_after_previous!: number | null;

  @ApiProperty()
  payment_deadline_days!: number;

  @ApiProperty()
  min_amount!: number;

  @ApiProperty({ nullable: true, type: Number })
  fee_amount_private!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  postage_amount_private!: number | null;

  @ApiProperty()
  consumer_fee_agb_confirmed!: boolean;

  @ApiProperty({ nullable: true, type: Number })
  fee_amount_company!: number | null;

  @ApiProperty()
  text_de!: string;

  @ApiProperty()
  text_en!: string;
}

export class DunningSettingsResponseDto {
  @ApiProperty()
  b2b_flat_fee_enabled!: boolean;

  @ApiProperty({
    description: 'Fixed § 458 UGB flat fee, applied once per invoice.',
  })
  b2b_flat_fee_amount!: number;

  @ApiProperty({ type: [DunningLevelResponseDto] })
  levels!: DunningLevelResponseDto[];
}

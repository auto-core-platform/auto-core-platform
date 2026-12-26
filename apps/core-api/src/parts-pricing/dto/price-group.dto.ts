import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PartsPriceBasis, PartsPriceRangeBasis } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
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

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateNamedCodeDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  code!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateNamedCodeDto extends PartialType(CreateNamedCodeDto) {}

export class PriceRuleDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing rule; omit for a new one.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100_000)
  sequence!: number;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(2147483647)
  brand_id?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  parts_group_id?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Max(2147483647)
  revenue_group_id?: number | null;

  @ApiPropertyOptional({
    enum: PartsPriceRangeBasis,
    enumName: 'PartsPriceRangeBasis',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(PartsPriceRangeBasis)
  range_basis?: PartsPriceRangeBasis | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  range_min?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999)
  range_max?: number | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsDateString()
  valid_from?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsDateString()
  valid_to?: string | null;

  @ApiProperty({ enum: PartsPriceBasis, enumName: 'PartsPriceBasis' })
  @IsEnum(PartsPriceBasis)
  basis!: PartsPriceBasis;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  price_list_id?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 1000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  markup_percent?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discount_percent?: number;
}

export class CreatePriceGroupDto extends CreateNamedCodeDto {
  @ApiPropertyOptional({ description: 'Group given to new customers.' })
  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @ApiPropertyOptional({
    type: [PriceRuleDto],
    description: 'The whole ordered rule list; replaces the stored one.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => PriceRuleDto)
  rules?: PriceRuleDto[];
}

export class UpdatePriceGroupDto extends PartialType(CreatePriceGroupDto) {}

export class NamedCodeResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  is_active!: boolean;
}

export class PriceListResponseDto extends NamedCodeResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Newest valid_from of the prices in this list (YYYY-MM-DD).',
  })
  newest_price_date!: string | null;

  @ApiProperty()
  price_count!: number;
}

export class PriceRuleResponseDto extends PriceRuleDto {}

export class RuleOverlapDto {
  @ApiProperty()
  first_sequence!: number;

  @ApiProperty()
  second_sequence!: number;
}

export class PriceGroupResponseDto extends NamedCodeResponseDto {
  @ApiProperty()
  is_default!: boolean;

  @ApiProperty()
  customer_count!: number;

  @ApiProperty({ type: [PriceRuleResponseDto] })
  rules!: PriceRuleResponseDto[];

  @ApiProperty({
    type: [RuleOverlapDto],
    description: 'Rules that can match the same part; a warning, not an error.',
  })
  overlaps!: RuleOverlapDto[];
}

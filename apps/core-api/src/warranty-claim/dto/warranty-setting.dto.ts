import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  WARRANTY_FIELD_KEYS,
  type WarrantyFieldKey,
} from '../warranty-field.catalog.js';

const MAX_AMOUNT = 1_000_000;

export class WarrantyFieldSettingDto {
  @ApiProperty({ enum: WARRANTY_FIELD_KEYS })
  @IsIn(WARRANTY_FIELD_KEYS)
  key!: WarrantyFieldKey;

  @ApiProperty()
  @IsBoolean()
  required!: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 2000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  maxLength?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  codes?: string[];
}

export class WarrantySharesDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  parts?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  labour?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  external?: number;
}

export class WarrantyMaxAmountsDto {
  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  parts?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  labour?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  external?: number;
}

export class WarrantyAnswerColumnsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  numberColumn!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  statusColumn!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  amountColumn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reasonColumn?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  approvedValues!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  rejectedValues!: string[];
}

export class WarrantyBrandConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  dealerNumber?: string;

  @ApiPropertyOptional({
    description:
      'AUT-4656: one warranty invoice per claim; absent or false = one per payer.',
  })
  @IsOptional()
  @IsBoolean()
  invoicePerClaim?: boolean;

  @ApiProperty({
    type: [WarrantyFieldSettingDto],
    description: 'In the order of the manufacturer portal.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((field: WarrantyFieldSettingDto) => field.key)
  @ValidateNested({ each: true })
  @Type(() => WarrantyFieldSettingDto)
  fields!: WarrantyFieldSettingDto[];

  @ApiProperty({ type: WarrantySharesDto })
  @ValidateNested()
  @Type(() => WarrantySharesDto)
  shares!: WarrantySharesDto;

  @ApiProperty({ type: WarrantyMaxAmountsDto })
  @ValidateNested()
  @Type(() => WarrantyMaxAmountsDto)
  maxAmounts!: WarrantyMaxAmountsDto;

  @ApiPropertyOptional({ type: WarrantyAnswerColumnsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => WarrantyAnswerColumnsDto)
  answer?: WarrantyAnswerColumnsDto;
}

export class WarrantyBrandSettingResponseDto {
  @ApiProperty() brandId!: number;
  @ApiProperty() brandName!: string;
  @ApiProperty({ type: WarrantyBrandConfigDto })
  config!: WarrantyBrandConfigDto;
}

export class WarrantyBrandSettingListResponseDto {
  @ApiProperty({ type: [WarrantyBrandSettingResponseDto] })
  data!: WarrantyBrandSettingResponseDto[];
}

export class WarrantyFieldValueDto {
  @ApiProperty({ enum: WARRANTY_FIELD_KEYS }) key!: WarrantyFieldKey;
  @ApiProperty() value!: string;
}

export class WarrantyShareWarningDto {
  @ApiProperty({ enum: ['parts', 'labour', 'external', 'total'] })
  category!: 'parts' | 'labour' | 'external' | 'total';
  @ApiProperty({ description: 'EUR, net' }) limit!: string;
  @ApiProperty({ description: 'EUR, net' }) amount!: string;
}

export class WarrantyClaimFieldsResponseDto {
  @ApiProperty({
    type: [WarrantyFieldSettingDto],
    description: 'Empty when the brand has no setting.',
  })
  fields!: WarrantyFieldSettingDto[];
  @ApiProperty({ type: [WarrantyFieldValueDto] })
  values!: WarrantyFieldValueDto[];
  @ApiProperty({ enum: WARRANTY_FIELD_KEYS, isArray: true })
  missing!: WarrantyFieldKey[];
  @ApiProperty({ type: [WarrantyShareWarningDto] })
  warnings!: WarrantyShareWarningDto[];
  @ApiProperty({ nullable: true, type: Number }) brandId!: number | null;
  @ApiProperty() answerFile!: boolean;
}

export class WarrantyReadinessEntryDto {
  @ApiProperty() claimId!: string;
  @ApiProperty({ enum: WARRANTY_FIELD_KEYS, isArray: true })
  missing!: WarrantyFieldKey[];
}

export class WarrantyReadinessResponseDto {
  @ApiProperty({ type: [WarrantyReadinessEntryDto] })
  data!: WarrantyReadinessEntryDto[];
}

export class ImportWarrantyAnswersDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  brandId!: number;
}

export class WarrantyAnswerSkippedDto {
  @ApiProperty() number!: string;
  @ApiProperty({
    enum: [
      'UNKNOWN_STATUS',
      'AMBIGUOUS',
      'NOT_OPEN',
      'BAD_AMOUNT',
      'AMOUNT_NOT_POSSIBLE',
      'CONFLICTING_ROWS',
    ],
  })
  reason!:
    | 'UNKNOWN_STATUS'
    | 'AMBIGUOUS'
    | 'NOT_OPEN'
    | 'BAD_AMOUNT'
    | 'AMOUNT_NOT_POSSIBLE'
    | 'CONFLICTING_ROWS';
}

export class WarrantyAnswerImportResponseDto {
  @ApiProperty() updated!: number;
  @ApiProperty() unchanged!: number;
  @ApiProperty({ type: [String] }) unknown!: string[];
  @ApiProperty({ type: [WarrantyAnswerSkippedDto] })
  skipped!: WarrantyAnswerSkippedDto[];
}

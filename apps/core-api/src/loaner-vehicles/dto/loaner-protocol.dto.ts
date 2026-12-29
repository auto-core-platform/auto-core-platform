import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LoanerClaimRule, LoanerProtocolPhase } from '@prisma/client';
import {
  TrimText,
  TrimTextToNull,
} from '../../common/validation/trimmed-text.js';

const MAX_CENTS = 10_000_000;

export class LoanerTermsInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ enum: ['de', 'en'] })
  @IsIn(['de', 'en'])
  language!: 'de' | 'en';

  @ApiProperty({ maxLength: 10000 })
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  body!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @TrimTextToNull()
  @IsString()
  @MaxLength(200)
  returnPlace?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: MAX_CENTS })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  deductibleCents?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: MAX_CENTS })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  fineProcessingCents?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: MAX_CENTS })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  fuelSurchargeCents?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: 1000000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  freeKm?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  pricePerKmCents?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 50 })
  @IsOptional()
  @TrimTextToNull()
  @IsString()
  @MaxLength(50)
  accidentPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @TrimTextToNull()
  @IsString()
  @MaxLength(200)
  countriesAbroad?: string | null;

  @ApiProperty()
  @IsBoolean()
  vignette!: boolean;

  @ApiProperty()
  @IsBoolean()
  casco!: boolean;
}

export class LoanerTermsVersionDto {
  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: ['de', 'en'] })
  language!: 'de' | 'en';

  @ApiProperty()
  body!: string;

  @ApiProperty({ type: String, nullable: true })
  returnPlace!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  deductibleCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fineProcessingCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fuelSurchargeCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  freeKm!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  pricePerKmCents!: number | null;

  @ApiProperty({ type: String, nullable: true })
  accidentPhone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  countriesAbroad!: string | null;

  @ApiProperty()
  vignette!: boolean;

  @ApiProperty()
  casco!: boolean;

  @ApiProperty()
  approvedAt!: Date;
}

export class LoanerTermsResponseDto {
  @ApiProperty({ type: () => LoanerTermsVersionDto, nullable: true })
  current!: LoanerTermsVersionDto | null;
}

export class LoanerProtocolTermsDto {
  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: ['de', 'en'] })
  language!: 'de' | 'en';

  @ApiProperty()
  text!: string;

  @ApiProperty({ type: String, nullable: true })
  returnPlace!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  deductibleCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  dailyRateCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  freeKm!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  pricePerKmCents!: number | null;

  @ApiProperty({ type: String, nullable: true })
  insuranceNote!: string | null;
}

export class LoanerProtocolSignatureDto {
  @ApiProperty({ enum: LoanerProtocolPhase })
  phase!: LoanerProtocolPhase;

  @ApiProperty()
  signedByName!: string;

  @ApiProperty()
  signedAt!: Date;
}

export class LoanerProtocolResponseDto {
  @ApiProperty({
    type: () => LoanerProtocolTermsDto,
    nullable: true,
    description:
      'Terms frozen at hand-over; before it the current approved version.',
  })
  terms!: LoanerProtocolTermsDto | null;

  @ApiProperty({ type: () => [LoanerProtocolSignatureDto] })
  signatures!: LoanerProtocolSignatureDto[];

  @ApiProperty({ type: String, format: 'date', nullable: true })
  damageClaimDueOn!: string | null;

  @ApiProperty({ enum: LoanerClaimRule, nullable: true })
  damageClaimRule!: LoanerClaimRule | null;
}

export class SignLoanerProtocolDto {
  @ApiProperty({ enum: LoanerProtocolPhase })
  @IsIn(Object.values(LoanerProtocolPhase))
  phase!: LoanerProtocolPhase;

  @ApiProperty({ maxLength: 200 })
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  signedByName!: string;

  @ApiProperty({ description: 'PNG data URL from the signature pad.' })
  @IsString()
  @MaxLength(1_500_000)
  signature!: string;

  @ApiPropertyOptional({
    description: 'Required at hand-over when the terms carry a deductible.',
  })
  @IsOptional()
  @IsBoolean()
  deductibleAcknowledged?: boolean;
}

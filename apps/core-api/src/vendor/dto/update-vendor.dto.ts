import {
  IsNotEmpty,
  IsEmail,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsNumber,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
  VENDOR_NAME_MAX_LENGTH,
  VENDOR_TEXT_ERROR_CODES,
} from './create-vendor.dto.js';

export class UpdateVendorDto {
  @TrimmedNonEmptyString(VENDOR_NAME_MAX_LENGTH, VENDOR_TEXT_ERROR_CODES)
  @IsOptional()
  name?: string;

  @IsEmail()
  @IsNotEmpty()
  @IsOptional()
  email?: string;

  @TrimmedNonEmptyString(
    VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
    VENDOR_TEXT_ERROR_CODES,
  )
  @IsOptional()
  accountNumber?: string;

  @IsArray()
  @IsInt({ each: true })
  @IsOptional()
  brandIds?: number[];

  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  paymentTermDays?: number | null;

  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  skontoDays?: number | null;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @IsOptional()
  skontoPercent?: number | null;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  addressStreet?: string | null;

  @IsString()
  @MaxLength(20)
  @IsOptional()
  addressZip?: string | null;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  addressCity?: string | null;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  addressCountry?: string | null;

  @IsString()
  @MaxLength(32)
  @IsOptional()
  vatId?: string | null;

  @IsString()
  @MaxLength(42)
  @IsOptional()
  iban?: string | null;

  @IsString()
  @MaxLength(16)
  @IsOptional()
  bic?: string | null;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

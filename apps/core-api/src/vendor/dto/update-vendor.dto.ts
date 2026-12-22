import {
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
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { PHONE_NUMBER_MAX_LENGTH } from '../../common/decorators/phone-number.decorator.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
  VENDOR_NAME_MAX_LENGTH,
  VENDOR_TEXT_ERROR_CODES,
  VendorContactDto,
} from './create-vendor.dto.js';

export class VendorBankConfirmationDto {
  @IsString()
  @MaxLength(200)
  contactName!: string;

  @ApiProperty({ description: 'Day of the phone call, YYYY-MM-DD' })
  @IsString()
  @MaxLength(10)
  confirmedOn!: string;
}

export class UpdateVendorDto {
  @TrimmedNonEmptyString(VENDOR_NAME_MAX_LENGTH, VENDOR_TEXT_ERROR_CODES)
  @IsOptional()
  name?: string;

  @IsEmail()
  @IsOptional()
  email?: string | null;

  @TrimmedNonEmptyString(
    VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
    VENDOR_TEXT_ERROR_CODES,
  )
  @IsOptional()
  accountNumber?: string | null;

  @IsString()
  @MaxLength(PHONE_NUMBER_MAX_LENGTH)
  @IsOptional()
  phone?: string | null;

  @IsString()
  @MaxLength(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH)
  @IsOptional()
  ownCustomerNumber?: string | null;

  @ApiProperty({ type: () => [VendorContactDto], required: false })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => VendorContactDto)
  @IsOptional()
  contacts?: VendorContactDto[];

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

  @ApiProperty({ type: () => VendorBankConfirmationDto, required: false })
  @ValidateNested()
  @Type(() => VendorBankConfirmationDto)
  @IsOptional()
  bankConfirmation?: VendorBankConfirmationDto;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

import {
  IsEmail,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsNumber,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMaxSize,
  IsObject,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PurchaseCostType } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';
import { PHONE_NUMBER_MAX_LENGTH } from '../../common/decorators/phone-number.decorator.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  VENDOR_ACCOUNT_NUMBER_MAX_LENGTH,
  VENDOR_NAME_MAX_LENGTH,
  VENDOR_TEXT_ERROR_CODES,
  VendorContactDto,
  VendorExtraAddressDto,
} from './create-vendor.dto.js';
import {
  ORDER_CUTOFF_PATTERN,
  PORTAL_URL_PATTERN,
  VENDOR_MAX_EXTRA_ADDRESSES,
  VENDOR_MAX_LEAD_DAYS,
} from '../vendor-delivery.js';

export class VendorBankConfirmationDto {
  @IsString()
  @MaxLength(200)
  contactName!: string;

  @ApiProperty({ description: 'Day of the phone call, YYYY-MM-DD' })
  @IsString()
  @MaxLength(10)
  confirmedOn!: string;
}

/** Wider than any write limit: a stored legacy value must stay comparable. */
const EXPECTED_VALUE_MAX_LENGTH = 1000;

/** The values the client had loaded for the fields it sends; a changed value answers 409 (AUT-3701). */
class VendorExpectedDto {
  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  iban?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  bic?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  addressStreet?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  addressZip?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  addressCity?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  addressCountry?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  vatId?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  email?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  phone?: string | null;

  @IsInt()
  @Max(VENDOR_MAX_LEAD_DAYS)
  @IsOptional()
  deliveryLeadDays?: number | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  orderCutoffTime?: string | null;

  @IsString()
  @MaxLength(EXPECTED_VALUE_MAX_LENGTH)
  @IsOptional()
  orderPortalUrl?: string | null;

  @ApiProperty({ type: 'array', items: { type: 'object' }, required: false })
  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  extraAddresses?: VendorExtraAddressDto[];

  // Stored entries are only compared, never written: no per-entry rules, so old data stays comparable.
  @ApiProperty({ type: 'array', items: { type: 'object' }, required: false })
  @IsArray()
  @IsObject({ each: true })
  @IsOptional()
  contacts?: VendorContactDto[];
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

  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    required: false,
    nullable: true,
    description: "Preset cost type of this supplier's bill lines (AUT-3274)",
  })
  @IsEnum(PurchaseCostType)
  @IsOptional()
  defaultCostType?: PurchaseCostType | null;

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

  @IsInt()
  @Min(0)
  @Max(VENDOR_MAX_LEAD_DAYS)
  @IsOptional()
  deliveryLeadDays?: number | null;

  @IsString()
  @Matches(ORDER_CUTOFF_PATTERN)
  @IsOptional()
  orderCutoffTime?: string | null;

  @IsString()
  @MaxLength(500)
  @Matches(PORTAL_URL_PATTERN)
  @IsOptional()
  orderPortalUrl?: string | null;

  @ApiProperty({ type: () => [VendorExtraAddressDto], required: false })
  @IsArray()
  @ArrayMaxSize(VENDOR_MAX_EXTRA_ADDRESSES)
  @ValidateNested({ each: true })
  @Type(() => VendorExtraAddressDto)
  @IsOptional()
  extraAddresses?: VendorExtraAddressDto[];

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiProperty({ type: () => VendorExpectedDto, required: false })
  @IsObject()
  @ValidateNested()
  @Type(() => VendorExpectedDto)
  @IsOptional()
  expected?: VendorExpectedDto;
}

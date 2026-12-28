import {
  IsEmail,
  IsNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsNumber,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMaxSize,
  IsIn,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { PHONE_NUMBER_MAX_LENGTH } from '../../common/decorators/phone-number.decorator.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  VENDOR_ADDRESS_KINDS,
  type VendorAddressKind,
} from '../vendor-delivery.js';

export const VENDOR_TEXT_ERROR_CODES = {
  summary: 'VENDOR_VALIDATION_FAILED',
  blank: 'VENDOR_FIELD_BLANK',
  tooLong: 'VENDOR_FIELD_TOO_LONG',
};

export const VENDOR_NAME_MAX_LENGTH = 200;
export const VENDOR_ACCOUNT_NUMBER_MAX_LENGTH = 50;

const hasText = (value: unknown): boolean =>
  typeof value === 'string' && value.trim() !== '';

export class VendorContactDto {
  // A contact needs a name or a role (AUT-3713): the name is only checked when it is filled or the role is not.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(
    (contact: VendorContactDto) =>
      (contact.name ?? '') !== '' || !hasText(contact.role),
  )
  @IsString()
  @IsNotEmpty({
    context: {
      summary: VENDOR_TEXT_ERROR_CODES.summary,
      code: 'VENDOR_CONTACT_NAME_OR_ROLE_REQUIRED',
    },
  })
  @MaxLength(120)
  name?: string | null;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  role?: string | null;

  @IsString()
  @MaxLength(PHONE_NUMBER_MAX_LENGTH)
  @IsOptional()
  phone?: string | null;

  @IsEmail()
  @IsOptional()
  email?: string | null;
}

export class VendorExtraAddressDto {
  @ApiProperty({
    enum: VENDOR_ADDRESS_KINDS,
    enumName: 'VendorAddressKind',
  })
  @IsIn(VENDOR_ADDRESS_KINDS)
  kind!: VendorAddressKind;

  @ApiProperty({ type: String, nullable: true, required: false })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  label?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  street?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  @IsString()
  @MaxLength(20)
  @IsOptional()
  zip?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  city?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  @IsString()
  @MaxLength(64)
  @IsOptional()
  country?: string | null;
}

export class CreateVendorDto {
  @TrimmedNonEmptyString(VENDOR_NAME_MAX_LENGTH, VENDOR_TEXT_ERROR_CODES)
  name!: string;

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
}

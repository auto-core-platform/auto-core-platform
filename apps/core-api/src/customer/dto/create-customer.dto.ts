import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  IsNumber,
} from 'class-validator';
import { CUSTOMER_VALIDATION_FAILED } from './customer-validation-codes.js';
import { ISO_COUNTRY_CODES } from '../customer-address.validation.js';
import { PhoneNumber } from '../../common/decorators/phone-number.decorator.js';
import { Transform } from 'class-transformer';
import {
  CustomerBlockLevel,
  CustomerSalutation,
  CustomerType,
  DisplayLanguage,
  CustomerPaymentMode,
} from '@prisma/client';

// Salutation text ends up in documents and emails, so line breaks and invisible characters are refused.
export const SINGLE_LINE_TEXT = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

// AUT-2672: names and address fields are single-line too; a refusal is the coded 400 with the field in `field_issues`.
export const SINGLE_LINE_OPTIONS = {
  message: '$property must be a single line without control characters',
  context: { summary: CUSTOMER_VALIDATION_FAILED, code: 'invalid_single_line' },
};

export class CreateCustomerDto {
  @ApiPropertyOptional({ enum: CustomerType, enumName: 'CustomerType' })
  @IsEnum(CustomerType)
  @IsOptional()
  type?: CustomerType;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  company_name?: string;

  // The name rule (CUSTOMER_NAME_REQUIRED) lives in the service, because it depends on the customer type. A missing
  // name must reach it instead of failing here as a DTO error (AUT-2477).
  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  first_name?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  last_name?: string;

  // Email is stored lower-case (AUT-2370). A form sends an empty field as "". The address is optional, so blank text means no address (null clears it on a
  // PATCH, and is stored as no address on create); only real text is checked as an address.
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || null : value,
  )
  @IsEmail()
  @MaxLength(254)
  @IsOptional()
  email?: string | null;

  // The advisor confirms at intake that this address is for order communication (ADR-0025 §8). Null is refused
  // rather than skipped, because IsOptional would let it through to the NOT NULL column.
  @ApiPropertyOptional()
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @IsBoolean()
  contact_email_ok?: boolean;

  @ApiPropertyOptional({ maxLength: 40 })
  @PhoneNumber({ summary: CUSTOMER_VALIDATION_FAILED })
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsString()
  @MaxLength(32)
  @IsOptional()
  vat_id?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  address_street?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  address_city?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsString()
  @MaxLength(20)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  address_zip?: string;

  // ISO 3166-1 alpha-2, normalized to upper case (AUT-2672). The ZIP rule per country lives in the service.
  @ApiPropertyOptional({ maxLength: 2, example: 'AT' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || undefined : value,
  )
  @IsString()
  @IsIn(ISO_COUNTRY_CODES, {
    message: '$property must be an ISO 3166-1 alpha-2 country code',
    context: { summary: CUSTOMER_VALIDATION_FAILED, code: 'invalid_country' },
  })
  @IsOptional()
  address_country?: string;

  @ApiPropertyOptional({
    enum: DisplayLanguage,
    enumName: 'DisplayLanguage',
    nullable: true,
  })
  @IsEnum(DisplayLanguage)
  @IsOptional()
  preferred_language?: DisplayLanguage | null;

  @ApiPropertyOptional({
    enum: CustomerSalutation,
    enumName: 'CustomerSalutation',
    nullable: true,
  })
  @IsEnum(CustomerSalutation)
  @IsOptional()
  salutation?: CustomerSalutation | null;

  // A form sends an empty field as ""; blank text clears the value (null on a PATCH).
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 60 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(60)
  @Matches(SINGLE_LINE_TEXT, {
    message: '$property must be a single line without control characters',
  })
  @IsOptional()
  title?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 60 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(60)
  @Matches(SINGLE_LINE_TEXT, {
    message: '$property must be a single line without control characters',
  })
  @IsOptional()
  title_suffix?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(200)
  @Matches(SINGLE_LINE_TEXT, {
    message: '$property must be a single line without control characters',
  })
  @IsOptional()
  letter_salutation?: string | null;

  @ApiPropertyOptional({
    enum: CustomerBlockLevel,
    enumName: 'CustomerBlockLevel',
  })
  @IsEnum(CustomerBlockLevel)
  @IsOptional()
  block_level?: CustomerBlockLevel;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(500)
  @IsOptional()
  block_reason?: string | null;

  // Customer-specific payment terms override the legal-entity default on new invoices (AUT-1170). Null clears them.
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 365,
  })
  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  payment_terms_days?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  payment_terms_text?: string | null;

  // AUT-4520: null is not accepted; left out on create, the company setting applies.
  @ApiPropertyOptional({
    enum: CustomerPaymentMode,
    enumName: 'CustomerPaymentMode',
    description: 'Pays immediately or on account.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CustomerPaymentMode)
  payment_mode?: CustomerPaymentMode;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 9999999999.99,
    description: 'Credit limit, gross; null removes it.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  @IsOptional()
  credit_limit?: number | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Different payer (bill-to customer); prefilled on new orders.',
  })
  @IsUUID()
  @IsOptional()
  default_bill_to_customer_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Labor price group (hourly rate); null clears it.',
  })
  @IsUUID()
  @IsOptional()
  labor_price_group_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Parts price group; null clears it. A new customer without the field gets the default group.',
  })
  @IsUUID()
  @IsOptional()
  parts_price_group_id?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100,
    description:
      'Fixed parts discount in percent, put on new stock lines; null removes it. Needs the payment-terms permission.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @IsOptional()
  parts_discount_percent?: number | null;

  @ApiPropertyOptional({
    description: 'Whether parts discounts are printed on documents.',
  })
  @IsBoolean()
  @IsOptional()
  show_parts_discount?: boolean;

  @ApiPropertyOptional({
    description:
      'DE § 24 UStG flat-rate farmer: no automatic Altteil VAT (ask the tax adviser).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  vat_flat_rate_farmer?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'AUT-4587: offered first as payer of warranty and goodwill work.',
  })
  @IsOptional()
  @IsBoolean()
  is_warranty_payer?: boolean;

  @ApiPropertyOptional({
    description: 'As payer, this customer wants an order number (AUT-4588).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  requires_order_number?: boolean;

  @ApiPropertyOptional({
    description: 'As payer, this customer wants an approval (AUT-4588).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  requires_approval?: boolean;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description: 'Tenant-defined custom field values keyed by definition key.',
  })
  @IsObject()
  @IsOptional()
  custom_fields?: Record<string, unknown>;
}

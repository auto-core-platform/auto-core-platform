import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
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
} from 'class-validator';
import { CUSTOMER_VALIDATION_FAILED } from './customer-validation-codes.js';
import { PhoneNumber } from '../../common/decorators/phone-number.decorator.js';
import { Transform } from 'class-transformer';
import {
  CustomerBlockLevel,
  CustomerSalutation,
  CustomerType,
  DisplayLanguage,
} from '@prisma/client';

// Salutation text ends up in documents and emails, so line breaks and invisible characters are refused.
const SINGLE_LINE_TEXT = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

export class CreateCustomerDto {
  @ApiPropertyOptional({ enum: CustomerType, enumName: 'CustomerType' })
  @IsEnum(CustomerType)
  @IsOptional()
  type?: CustomerType;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  company_name?: string;

  // The name rule (CUSTOMER_NAME_REQUIRED) lives in the service, because it depends on the customer type. A missing
  // name must reach it instead of failing here as a DTO error (AUT-2477).
  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  first_name?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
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
  @IsOptional()
  address_street?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  address_city?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsString()
  @MaxLength(20)
  @IsOptional()
  address_zip?: string;

  // Rest accepts a free-text country (the MCP schema is restricted to an ISO code), so only a generous cap applies here.
  @ApiPropertyOptional({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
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
    type: Object,
    additionalProperties: true,
    description: 'Tenant-defined custom field values keyed by definition key.',
  })
  @IsObject()
  @IsOptional()
  custom_fields?: Record<string, unknown>;
}

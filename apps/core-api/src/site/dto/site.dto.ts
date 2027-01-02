import { RepairOrderRequirement } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { PhoneNumber } from '../../common/decorators/phone-number.decorator.js';
import { MoneyAmount } from '../../common/decorators/money-amount.decorator.js';
import {
  LOANER_DRIVER_RETENTION_MAX_MONTHS,
  LOANER_DRIVER_RETENTION_MIN_MONTHS,
} from '../../loaner-vehicles/loaner-driver-retention.js';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  Max,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const SHOP_SUPPLIES_BASES = ['LABOR', 'PARTS', 'BOTH'] as const;
export type ShopSuppliesBaseValue = (typeof SHOP_SUPPLIES_BASES)[number];

export const SUPPORTED_LEGAL_ENTITY_COUNTRIES = ['AT', 'DE'] as const;
export type SupportedLegalEntityCountry =
  (typeof SUPPORTED_LEGAL_ENTITY_COUNTRIES)[number];

const RKSV_MODES = [
  'OFF',
  'UNKNOWN',
  'REQUIRED_EXTERNAL_KASSE',
  'REQUIRED_ACP_RKSV',
  'REQUIRED_ACP_TSE',
] as const;
const VAT_TAXATIONS = ['AGREED', 'RECEIVED'] as const;

export class CreateLegalEntityDto {
  @ApiProperty({ maxLength: 120 })
  @TrimmedNonEmptyString(120, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;

  @ApiProperty({ enum: SUPPORTED_LEGAL_ENTITY_COUNTRIES })
  @IsIn(SUPPORTED_LEGAL_ENTITY_COUNTRIES)
  countryIso!: SupportedLegalEntityCountry;
}

export class UpdateLegalEntityDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @TrimmedNonEmptyString(120, MASTER_DATA_TEXT_ERROR_CODES)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressStreet?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  addressZip?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  addressCity?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  taxNumber?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  vatId?: string;

  @ApiPropertyOptional({ maxLength: 34 })
  @IsOptional()
  @IsString()
  @MaxLength(34)
  iban?: string;

  @ApiPropertyOptional({ maxLength: 11 })
  @IsOptional()
  @IsString()
  @MaxLength(11)
  bic?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bankName?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @IsOptional()
  @ValidateIf((_, value) => typeof value === 'string' && value.trim() !== '')
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @PhoneNumber()
  phone?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  registrationNumber?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  registrationCourt?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  representatives?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 365 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermsDays?: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  paymentTermsText?: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: LOANER_DRIVER_RETENTION_MIN_MONTHS,
    maximum: LOANER_DRIVER_RETENTION_MAX_MONTHS,
    description:
      'Months loaner driver data is kept after the return; null = country default (AT 13, DE 12).',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(LOANER_DRIVER_RETENTION_MIN_MONTHS)
  @Max(LOANER_DRIVER_RETENTION_MAX_MONTHS)
  loanerDriverRetentionMonths?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Own gross limit for invoices without customer data; at most the statutory one (AT 400, DE 250), null = statutory.',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  // Input bound only; the statutory limit per country answers with SMALL_AMOUNT_LIMIT_TOO_HIGH.
  @Max(10_000)
  smallAmountInvoiceLimit?: number | null;

  @ApiPropertyOptional({
    description:
      'AT only: allow the manual taxable "Wert Altteil (Tausch)" line. Default off.',
  })
  @IsOptional()
  @IsBoolean()
  atCoreValueTaxation?: boolean;

  @ApiPropertyOptional({
    description:
      'Freight and packaging billed with goods are part of their stock value. Default on.',
  })
  @IsOptional()
  @IsBoolean()
  freightInInventoryCost?: boolean;

  @ApiPropertyOptional({
    description:
      'Print the service advisor of the order on the job card and as contact on new estimates. Default off.',
  })
  @IsOptional()
  @IsBoolean()
  printServiceAdvisor?: boolean;

  @ApiPropertyOptional({
    enum: RepairOrderRequirement,
    description:
      'Signed repair order at drop-off: off, remind (default) or required before work starts.',
  })
  @IsOptional()
  @IsIn(Object.values(RepairOrderRequirement))
  repairOrderRequirement?: RepairOrderRequirement;

  @ApiPropertyOptional({
    description: 'Automatic shop supplies surcharge on drafts.',
  })
  @IsOptional()
  @IsBoolean()
  shopSuppliesEnabled?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100,
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  shopSuppliesPercent?: number | null;

  @ApiPropertyOptional({ enum: SHOP_SUPPLIES_BASES })
  @IsOptional()
  @IsIn(SHOP_SUPPLIES_BASES)
  shopSuppliesBase?: ShopSuppliesBaseValue;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100000,
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @MoneyAmount(10, 2, 100000)
  shopSuppliesCapNet?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(80)
  shopSuppliesRevenueGroup?: string | null;

  @ApiPropertyOptional({
    enum: RKSV_MODES,
  })
  @IsOptional()
  @IsIn(RKSV_MODES)
  rksvMode?: (typeof RKSV_MODES)[number];

  @ApiPropertyOptional({
    enum: VAT_TAXATIONS,
    nullable: true,
    description: 'AGREED (Soll) or RECEIVED (Ist, § 20 UStG)',
  })
  @IsOptional()
  @IsIn(VAT_TAXATIONS)
  vatTaxation?: (typeof VAT_TAXATIONS)[number] | null;
}

export class LegalEntitySellerReadinessDto {
  @ApiProperty()
  is_ready!: boolean;

  @ApiProperty({ type: [String] })
  missing_fields!: string[];
}

export class LegalEntityResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tenant_id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: SUPPORTED_LEGAL_ENTITY_COUNTRIES })
  country_iso!: SupportedLegalEntityCountry;

  @ApiProperty()
  is_active!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  address_street!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  address_line2!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  address_zip!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  address_city!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  tax_number!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  vat_id!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  iban!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  bic!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  bank_name!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  email!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  registration_number!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  registration_court!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  representatives!: string | null;

  @ApiProperty({ minimum: 0, maximum: 365 })
  payment_terms_days!: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  payment_terms_text!: string | null;

  @ApiProperty()
  at_core_value_taxation!: boolean;

  @ApiProperty()
  freight_in_inventory_cost!: boolean;

  @ApiProperty()
  print_service_advisor!: boolean;

  @ApiProperty({ enum: RepairOrderRequirement })
  repair_order_requirement!: RepairOrderRequirement;

  @ApiProperty()
  shop_supplies_enabled!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  shop_supplies_percent!: string | null;

  @ApiProperty({ enum: SHOP_SUPPLIES_BASES })
  shop_supplies_base!: ShopSuppliesBaseValue;

  @ApiPropertyOptional({ type: String, nullable: true })
  shop_supplies_cap_net!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  small_amount_invoice_limit!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  shop_supplies_revenue_group!: string | null;

  @ApiProperty({ type: LegalEntitySellerReadinessDto })
  seller_readiness!: LegalEntitySellerReadinessDto;

  @ApiProperty({ enum: RKSV_MODES })
  rksv_mode!: string;

  @ApiProperty({ enum: VAT_TAXATIONS, nullable: true })
  vat_taxation!: string | null;
}

export class CreateSiteOpeningHourDto {
  @ApiProperty({ minimum: 1, maximum: 7 })
  @IsInt()
  @Min(1)
  @Max(7)
  weekday!: number;

  @ApiProperty()
  @IsBoolean()
  isClosed!: boolean;

  @ApiProperty({ example: '07:30' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  openTime!: string;

  @ApiProperty({ example: '17:00' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  closeTime!: string;
}

const SITE_CODE_MAX_LENGTH = 32;
/** Letters, digits, "-" and "_"; checked on write only, existing codes stay valid. */
const SITE_CODE_PATTERN = /^[A-Za-z0-9_-]+$/;

export class CreateSiteDto {
  @ApiProperty()
  @IsString()
  legalEntityId!: string;

  @ApiProperty({ maxLength: 32, pattern: '^[A-Za-z0-9_-]+$' })
  @TrimmedNonEmptyString(SITE_CODE_MAX_LENGTH, MASTER_DATA_TEXT_ERROR_CODES)
  @Matches(SITE_CODE_PATTERN)
  code!: string;

  @ApiProperty({ maxLength: 120 })
  @TrimmedNonEmptyString(120, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressStreet?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  addressCity?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  addressZip?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressCountry?: string;

  @ApiPropertyOptional({ example: 'Europe/Vienna' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ minimum: 15, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(60)
  slotMinutes?: number;

  @ApiPropertyOptional({ example: 'AT' })
  @IsOptional()
  @IsString()
  holidayCountryIso?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  holidaySubdivisionCode?: string;

  @ApiPropertyOptional({ type: [CreateSiteOpeningHourDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSiteOpeningHourDto)
  openingHours?: CreateSiteOpeningHourDto[];
}

export class UpdateSiteFiscalRegisterDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  providerCashRegisterId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  providerScuId?: string;

  @ApiPropertyOptional({ enum: ['TEST', 'LIVE'] })
  @IsOptional()
  @IsIn(['TEST', 'LIVE'])
  env?: 'TEST' | 'LIVE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  providerState?: string;

  @ApiPropertyOptional({
    description: 'Opaque GSM secret ref; never the API key.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  @Matches(/^[a-zA-Z0-9/._:-]+$/)
  credentialsSecretRef?: string | null;
}

export class UpdateSiteDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @TrimmedNonEmptyString(120, MASTER_DATA_TEXT_ERROR_CODES)
  name?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressStreet?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  addressCity?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  addressZip?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  addressCountry?: string;

  @ApiPropertyOptional({ example: 'Europe/Vienna' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ example: 'AT' })
  @IsOptional()
  @IsIn(SUPPORTED_LEGAL_ENTITY_COUNTRIES)
  holidayCountryIso?: SupportedLegalEntityCountry;

  @ApiPropertyOptional({ description: 'Empty string clears the value.' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  holidaySubdivisionCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 365,
    description:
      'Counter parts not collected after this many days are listed (AUT-4512).',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(365)
  partsPickupReminderDays?: number;

  @ApiPropertyOptional({ type: UpdateSiteFiscalRegisterDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSiteFiscalRegisterDto)
  fiscalRegister?: UpdateSiteFiscalRegisterDto;
}

export class CreateSiteMembershipDto {
  @ApiProperty()
  @IsString()
  userId!: string;
}

/**
 * PATCH /api/me/active-site body (ruling 9). `siteId: null` clears the active
 * site (membership revoke / site deactivation recovery).
 */
export class SetActiveSiteDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Site id to activate from GET /api/me/sites, or null to clear.',
  })
  @IsOptional()
  @IsUUID()
  siteId!: string | null;
}

export class MeSiteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  legalEntityId!: string;

  @ApiPropertyOptional()
  legalEntityName?: string;
}

/** AUT-3224: why the caller has no site, and whom to ask. */
export class MeSiteSetupDto {
  @ApiProperty({ description: 'The tenant has at least one active site.' })
  hasSite!: boolean;

  @ApiProperty({
    description: 'The tenant has at least one active legal entity.',
  })
  hasLegalEntity!: boolean;

  @ApiProperty({
    type: [String],
    description: 'Names of the tenant owners, else admins (at most two).',
  })
  contacts!: string[];
}

export class ActiveSiteResponseDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  activeSiteId!: string | null;
}

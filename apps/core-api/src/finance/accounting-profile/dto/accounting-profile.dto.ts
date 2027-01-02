import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CUSTOMER_PAYMENT_SOURCES,
  type CustomerPaymentSource,
} from '../accounting-profile.serializer-params.js';

/** AUT-3330: Steuercodes of the tax-free and not taxable cases. */
export class TaxCaseSteuercodesDto {
  @ApiPropertyOptional({
    description: 'Steuercode for intra-community supply (1 to 4 digits).',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  icSupply?: string | null;

  @ApiPropertyOptional({
    description: 'Steuercode for reverse charge (1 to 4 digits).',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  reverseCharge?: string | null;

  @ApiPropertyOptional({
    description: 'Steuercode for export to a third country (1 to 4 digits).',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  export?: string | null;

  @ApiPropertyOptional({
    description:
      'Steuercode for service to a third-country business (1 to 4 digits).',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  thirdCountryService?: string | null;
}

export class RzlSteuercodesDto extends TaxCaseSteuercodesDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description: 'RZL Steuercode for 20% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat20?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description: 'RZL Steuercode for 13% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat13?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description: 'RZL Steuercode for 10% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat10?: string | null;
}

export class RzlSerializerParamsDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  firmNumber?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 16,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16)
  costCenterLength?: number | null;

  @ApiPropertyOptional({ type: RzlSteuercodesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RzlSteuercodesDto)
  steuercodes?: RzlSteuercodesDto;
}

export class BmdSteuercodesDto extends TaxCaseSteuercodesDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description:
      'BMD Steuercode (tax key defined per BMD client) for 20% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat20?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description:
      'BMD Steuercode (tax key defined per BMD client) for 13% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat13?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 4,
    description:
      'BMD Steuercode (tax key defined per BMD client) for 10% VAT (1 to 4 digits).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  vat10?: string | null;
}

export class BmdSerializerParamsDto {
  @ApiPropertyOptional({ type: BmdSteuercodesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BmdSteuercodesDto)
  steuercodes?: BmdSteuercodesDto;
}

export class MarginSchemeSerializerParamsDto {
  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Lifts the margin-scheme export block for this legal entity on the DATEV profile (AUT-369). Off by default.',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 9,
    description:
      'Ledger account for the frozen margin VAT (1 to 9 digits). Required when enabled.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vatAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 9,
    description:
      'Ledger account for the trade-in line of a margin-scheme sale (1 to 9 digits). Required to export such a sale.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  tradeInAccount?: string | null;
}

export class DatevPurchaseTaxKeysDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  intraCommunity19?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  intraCommunity7?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  reverseCharge19?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  reverseCharge7?: string | null;
}

export class DatevSerializerParamsDto {
  @ApiPropertyOptional({ type: DatevPurchaseTaxKeysDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DatevPurchaseTaxKeysDto)
  purchaseTaxKeys?: DatevPurchaseTaxKeysDto;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  thirdCountryExpenseAccount?: string | null;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Write date of supply and tax period into the DATEV file (AUT-4535). Off by default.',
  })
  @IsOptional()
  @IsBoolean()
  writeSupplyPeriod?: boolean;
}

export class PurchaseCostTypeAccountsDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  PARTS?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  FREIGHT?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  PACKAGING?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  RENT?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  ENERGY?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  EXTERNAL_SERVICE?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  OTHER?: string | null;
}

export class BadDebtTaxAccountsDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vat20?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vat19?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vat13?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vat10?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vat7?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  margin?: string | null;
}

export class AccountingProfileSerializerParamsDto {
  @ApiPropertyOptional({
    type: PurchaseCostTypeAccountsDto,
    nullable: true,
    description:
      'Expense account per cost type of incoming bill lines (AUT-3274). A sent object replaces the stored one.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PurchaseCostTypeAccountsDto)
  purchaseCostTypeAccounts?: PurchaseCostTypeAccountsDto | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Non-VAT posting account for document rounding. Use an account without automatic VAT.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  roundingAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Account for money paid in the name of the customer (AUT-4550), booked without a tax code. No default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  passThroughAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Account for NoVA on vehicle sales.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  novaAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Account for the loss of a written-off bad debt. No default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  badDebtLossAccount?: string | null;

  @ApiPropertyOptional({
    type: BadDebtTaxAccountsDto,
    nullable: true,
    description:
      'Account for the VAT correction of a bad debt, per VAT rate and for margin VAT. A sent object replaces the stored one. No default.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => BadDebtTaxAccountsDto)
  badDebtTaxAccounts?: BadDebtTaxAccountsDto | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Non-VAT posting code for document rounding in RZL or BMD.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,4}$/)
  roundingSteuercode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Optional ledger account for Bestandsveränderung (valued stock corrections). Unmapped by default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  stockAdjustmentAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Second account for stock adjustments: the inventory account (AUT-2596). 1 to 9 digits.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  stockAdjustmentStockAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Expense account for incoming bills (DATEV and RZL, AUT-1541, AUT-2430). 1 to 9 digits.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  purchaseExpenseAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Balance account a bought vehicle is posted to (AUT-4417). 1 to 9 digits, no default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vehiclePurchaseStockAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Creditor account of private vehicle sellers (AUT-4417). 1 to 9 digits, no default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vehiclePurchaseSellerAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Contra account of own preparation work on a stock vehicle (AUT-4528). 1 to 9 digits, no default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vehicleWorkAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Contra account of external cost on a stock vehicle (AUT-4528). 1 to 9 digits, no default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vehicleExternalCostAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Account the cost of a sold vehicle is booked to (AUT-4528). 1 to 9 digits, no default.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  vehicleCostOfSaleAccount?: string | null;

  @ApiPropertyOptional({
    enum: CUSTOMER_PAYMENT_SOURCES,
    nullable: true,
    description:
      'Where customer bank payments are booked from (AUT-4531). No default.',
  })
  @IsOptional()
  @IsIn(CUSTOMER_PAYMENT_SOURCES)
  customerPaymentSource?: CustomerPaymentSource | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Bank or transit account of customer payments and refunds (AUT-4531). 1 to 9 digits.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  customerPaymentAccount?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Clearing account for customer credit offsets (AUT-4531). 1 to 9 digits.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,9}$/)
  customerOffsetAccount?: string | null;

  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description:
      'Export one booking row per document line instead of one per account and tax code (AUT-2904). Off by default.',
  })
  @IsOptional()
  @IsBoolean()
  bookingRowsPerLine?: boolean | null;

  @ApiPropertyOptional({ type: RzlSerializerParamsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RzlSerializerParamsDto)
  rzl?: RzlSerializerParamsDto;

  @ApiPropertyOptional({ type: BmdSerializerParamsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BmdSerializerParamsDto)
  bmd?: BmdSerializerParamsDto;

  @ApiPropertyOptional({ type: DatevSerializerParamsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DatevSerializerParamsDto)
  datev?: DatevSerializerParamsDto;

  @ApiPropertyOptional({ type: MarginSchemeSerializerParamsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MarginSchemeSerializerParamsDto)
  marginScheme?: MarginSchemeSerializerParamsDto;
}

export class AccountingMappingRuleDto {
  @ApiProperty()
  @IsString()
  sourceCategoryKey!: string;

  @ApiProperty()
  @IsString()
  sourceCategoryLabel!: string;

  @ApiProperty({ enum: ['STANDARD', 'MARGIN_SCHEME'] })
  @IsIn(['STANDARD', 'MARGIN_SCHEME'])
  taxMode!: 'STANDARD' | 'MARGIN_SCHEME';

  @ApiProperty()
  @IsString()
  taxRate!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(16)
  revenueAccount!: string;

  @ApiProperty({ enum: ['automatic', 'manual_bu'] })
  @IsIn(['automatic', 'manual_bu'])
  taxTreatment!: 'automatic' | 'manual_bu';

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  buKey?: string | null;
}

export class UpdateAccountingProfileDto {
  @ApiProperty({
    description: 'Optimistic-lock version from the last GET response',
  })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  profileCode?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  formatVersion?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  chart?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 8 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  accountLength?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  advisorNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 32 })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  clientNumber?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 12,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  fiscalYearStartMonth?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 16 })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  defaultDebtorAccount?: string | null;

  @ApiPropertyOptional({ type: [AccountingMappingRuleDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AccountingMappingRuleDto)
  mappingRules?: AccountingMappingRuleDto[];

  @ApiPropertyOptional({
    type: AccountingProfileSerializerParamsDto,
    description:
      'Serializer-specific parameters: RZL firm number and Steuercodes, BMD Steuercodes. Expand-only JSON storage.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AccountingProfileSerializerParamsDto)
  serializerParams?: AccountingProfileSerializerParamsDto;

  @ApiPropertyOptional({
    description:
      'Gates accounting CSV export only; does not affect invoice issuance readiness',
  })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class SourceCategoryDefinitionDto {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ enum: ['STANDARD', 'MARGIN_SCHEME'] })
  taxMode!: 'STANDARD' | 'MARGIN_SCHEME';

  @ApiProperty()
  taxRate!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  suggestedRevenueAccount!: string | null;
}

export class AccountingProfileReadinessDto {
  @ApiProperty()
  is_ready!: boolean;

  @ApiProperty({ type: [String] })
  missing_fields!: string[];

  @ApiProperty({ type: [String] })
  unmapped_categories!: string[];
}

export class AccountingProfileResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tenant_id!: string;

  @ApiProperty()
  legal_entity_id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  is_enabled!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  profile_code!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  format_version!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  chart!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  account_length!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  advisor_number!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  client_number!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  fiscal_year_start_month!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  default_debtor_account!: string | null;

  @ApiProperty({ type: AccountingProfileSerializerParamsDto })
  serializer_params!: AccountingProfileSerializerParamsDto;

  @ApiProperty({
    type: Boolean,
    description:
      'Whether the platform releases this profile code for CSV generation (RZL is gated by ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED, BMD by ACCOUNTING_EXPORT_BMD_SERIALIZER_ENABLED).',
  })
  serializer_released!: boolean;

  @ApiProperty({
    type: [String],
    description:
      'Export-only configuration gaps (RZL firm number and Steuercodes; BMD Steuercodes; format version; chart; account length; default debtor account). Empty when complete or not applicable. Does not affect invoice issuance.',
  })
  export_missing_fields!: string[];

  @ApiProperty({ type: [AccountingMappingRuleDto] })
  mapping_rules!: AccountingMappingRuleDto[];

  @ApiProperty({ type: [SourceCategoryDefinitionDto] })
  required_source_categories!: SourceCategoryDefinitionDto[];

  @ApiProperty({ type: [SourceCategoryDefinitionDto] })
  optional_source_categories!: SourceCategoryDefinitionDto[];

  @ApiProperty({ type: AccountingProfileReadinessDto })
  mapping_readiness!: AccountingProfileReadinessDto;

  @ApiProperty({
    type: [String],
    description:
      'Tax rates an invoice of this country could carry that the profile cannot book (e.g. "13.00"). Empty when every invoice line can be issued.',
  })
  issuance_unmapped_tax_rates!: string[];
}

import { CustomerPaymentMode } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';

export class FinanceLegalEntityOptionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class FinanceSettingsResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  fiscal_year_start_month!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Legal entity whose invoice number series and lock date this response carries.',
  })
  legal_entity_id!: string | null;

  @ApiProperty({
    type: [FinanceLegalEntityOptionDto],
    description:
      'Active legal entities to pick from; the picker is shown for two or more.',
  })
  legal_entities!: FinanceLegalEntityOptionDto[];

  @ApiProperty({ type: String, required: false, nullable: true })
  lock_date!: Date | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Last day of the month in closing: only finance.closing.post may book up to it (AUT-4900).',
  })
  closing_date?: Date | null;

  @ApiProperty()
  next_invoice_number!: number;

  @ApiProperty()
  invoice_prefix!: string;

  @ApiProperty({ required: false, description: 'Absent without legal entity.' })
  credit_note_prefix?: string;

  @ApiProperty({
    required: false,
    description: 'Next credit note number of a prefix with {YYYY}.',
  })
  next_credit_note_number?: number;

  @ApiProperty({
    required: false,
    description: 'Next credit note number of a prefix without {YYYY}.',
  })
  next_credit_note_number_without_year?: number;

  @ApiProperty()
  next_sales_order_number!: number;

  @ApiProperty()
  sales_order_prefix!: string;

  @ApiProperty()
  next_workshop_order_number!: number;

  @ApiProperty()
  workshop_order_prefix!: string;

  @ApiProperty()
  next_vehicle_purchase_number!: number;

  @ApiProperty()
  vehicle_purchase_prefix!: string;

  @ApiProperty()
  next_vehicle_sale_number!: number;

  @ApiProperty()
  vehicle_sale_prefix!: string;

  @ApiProperty()
  next_vehicle_order_number!: number;

  @ApiProperty()
  vehicle_order_prefix!: string;

  @ApiProperty()
  bank_reconciliation_enabled!: boolean;

  @ApiProperty()
  split_invoicing_enabled!: boolean;

  @ApiProperty({
    type: String,
    description:
      'AUT-3871: overrun threshold in gross percent, as a decimal string.',
  })
  estimate_overrun_threshold_pct!: string;

  @ApiProperty({
    type: String,
    description: 'AUT-2915: Kleinbetrag write-off limit in EUR.',
  })
  write_off_small_amount_limit!: string;

  @ApiProperty({
    description: 'AUT-2925: days before open customer credit is due.',
  })
  customer_advance_due_days!: number;

  @ApiProperty({
    type: String,
    description: 'AUT-2915: Skonto write-off limit in percent of the invoice.',
  })
  write_off_skonto_percent_limit!: string;

  @ApiProperty()
  dunning_enabled!: boolean;

  @ApiProperty()
  inventory_count_four_eyes!: boolean;

  @ApiProperty({
    enum: CustomerPaymentMode,
    enumName: 'CustomerPaymentMode',
  })
  default_customer_payment_mode!: CustomerPaymentMode;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_labor_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_fee_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_vehicle_margin_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_vehicle_standard_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_accessory_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_transfer_id!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  default_revenue_group_manual_id!: number | null;
}

export class RevenueGroupResponseDto {
  @ApiProperty()
  id!: number;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  tax_rate!: number;

  @ApiProperty()
  account_number!: string;

  @ApiProperty()
  is_default!: boolean;

  @ApiProperty()
  is_active!: boolean;

  @ApiProperty({ description: 'Articles assigned to this group' })
  catalog_item_count!: number;

  @ApiProperty({ description: 'Margin rules that use this group' })
  margin_rule_count!: number;
}

export class RevenueGroupTaxRatesResponseDto {
  @ApiProperty({
    type: [Number],
    example: [0, 10, 13, 20],
    description: 'VAT rates allowed for new revenue groups of this tenant',
  })
  allowed_tax_rates!: number[];
}

export class RevenueGroupWarningDto {
  @ApiProperty({ example: 'REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE' })
  code!: string;

  @ApiProperty({ example: 'account_number' })
  field!: string;

  @ApiProperty({
    type: [String],
    description: 'Groups that use the same account with another tax rate',
  })
  group_names!: string[];
}

export class RevenueGroupCreatedResponseDto extends RevenueGroupResponseDto {
  @ApiProperty({ type: [RevenueGroupWarningDto] })
  warnings!: RevenueGroupWarningDto[];
}

import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  CostBearer,
  DiscountType,
  InvoiceLineKind,
  PriceSource,
  InvoiceOrigin,
  InvoiceStatus,
  InvoiceTaxMode,
  InvoiceTaxCase,
  CustomerType,
  WarrantyClaimType,
} from '@prisma/client';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import {
  INVOICE_PAYMENT_STATES,
  type InvoicePaymentState,
} from '../../finance/receivables/invoice-balance.js';
import { CustomerVehicleReferenceDto } from './customer-vehicle-reference.dto.js';

export class InvoiceItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  catalog_item_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  workshop_task_line_item_id?: string | null;

  @ApiPropertyOptional({
    enum: InvoiceLineKind,
    enumName: 'InvoiceLineKind',
    nullable: true,
  })
  line_kind?: InvoiceLineKind | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'AUT-4908: the part line this core charge, deposit or old-part VAT belongs to.',
  })
  linked_line_id?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Taxable value of the old part; only its VAT is added.',
  })
  core_value_net?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  sku?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'AUT-4656: warranty claim of this line.',
  })
  warranty_claim_id?: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, example: '1.00' })
  quantity!: string;

  @ApiProperty({ type: String, example: '10.00' })
  unit_price!: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    example: '35.00',
    description:
      'Price incl. VAT of a line agreed gross; the totals follow it to the cent.',
  })
  gross_unit_price?: string | null;

  @ApiProperty()
  tax_rate!: number;

  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    required: false,
    nullable: true,
  })
  line_discount_type?: DiscountType | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  line_discount_value?: string | null;

  @ApiProperty({
    enum: PriceSource,
    enumName: 'PriceSource',
    required: false,
    nullable: true,
  })
  price_source?: PriceSource | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  price_group_code?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  price_rule_name?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  line_total?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    example: '144.50',
    description:
      'Line net after line and global discount, rounded half-up. The lines add up to total_net.',
  })
  net_amount?: string;

  @ApiPropertyOptional({
    type: String,
    example: '144.50',
    description:
      'Line net after the line discount only (AUT-3334); set where the invoice discount reduced the line.',
  })
  net_before_invoice_discount?: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  revenue_group_name?: string | null;

  @ApiProperty({
    required: false,
    description: 'The automatic shop supplies surcharge line.',
  })
  is_shop_supplies?: boolean;

  @ApiPropertyOptional({
    description:
      'AUT-4537: delivery of `collective_deliveries` this line belongs to. Only on the detail read.',
  })
  delivery_id?: string;
}

export class InvoiceTaxBucketDto {
  @ApiProperty({ type: String, example: '20.00' })
  rate!: string;

  @ApiProperty({ type: String, example: '100.00' })
  net!: string;

  @ApiProperty({ type: String, example: '20.00' })
  tax!: string;

  @ApiProperty({ type: String, example: '120.00' })
  gross!: string;
}

export class InvoicePaymentTermsDto {
  @ApiProperty({ type: Number, example: 14 })
  days!: number;

  @ApiProperty({
    type: String,
    example: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
  })
  text!: string;
}

export class InvoiceOrderRefDto {
  @ApiProperty({ example: 'SO-2026-1001' })
  order_number!: string;

  @ApiPropertyOptional({
    description:
      'Sales orders only: hidden carrier of an invoice without an order.',
  })
  invoice_only?: boolean;
}

export class InvoiceOrderingCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: CustomerType, enumName: 'CustomerType' })
  type!: CustomerType;

  @ApiProperty({ type: String, required: false, nullable: true })
  company_name?: string | null;

  @ApiProperty()
  first_name!: string;

  @ApiProperty()
  last_name!: string;
}

/** The snapshot freezes the name only, so the customer has no id here. */
export class InvoiceDeliveryCustomerDto extends OmitType(
  InvoiceOrderingCustomerDto,
  ['id'] as const,
) {}

export class InvoiceCollectiveDeliveryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'LS-2026-000123' })
  number!: string;

  @ApiProperty({ example: '2026-12-03' })
  date!: string;

  @ApiProperty({ format: 'uuid' })
  sales_order_id!: string;

  @ApiProperty({ example: 'SO-2026-1001' })
  order_number!: string;

  @ApiPropertyOptional({
    description: "AUT-4910: the customer's order number of that order.",
  })
  customer_order_number?: string;

  @ApiPropertyOptional({
    type: () => InvoiceDeliveryCustomerDto,
    description: 'Set when it is not the invoice recipient.',
  })
  ordering_customer?: InvoiceDeliveryCustomerDto;
}

export class InvoiceSalesOrderRefDto extends InvoiceOrderRefDto {
  @ApiPropertyOptional({
    type: () => InvoiceOrderingCustomerDto,
    description: 'Ordering customer of the sales order (detail only).',
  })
  customer?: InvoiceOrderingCustomerDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "AUT-4910: the customer's order number (detail only).",
  })
  payer_order_number?: string | null;

  @ApiPropertyOptional({
    description:
      "AUT-4910: false when the invoice goes to somebody else than the order's recipient, whose number it is (detail only).",
  })
  order_number_applies?: boolean;
}

export class InvoiceSiteRefDto {
  @ApiProperty({ example: 'Graz' })
  name!: string;
}

export class InvoiceDiscountShareDto {
  @ApiProperty({ type: String, example: '20.00' })
  rate!: string;

  @ApiProperty({ type: String, example: '33.33' })
  amount!: string;
}

export class InvoiceDiscountSummaryDto {
  @ApiProperty({ type: String, example: '521.04' })
  subtotal!: string;

  @ApiProperty({ type: String, example: '33.34' })
  amount!: string;

  @ApiProperty({ type: [InvoiceDiscountShareDto] })
  rates!: InvoiceDiscountShareDto[];
}

/** AUT-4829: the document discount of the credited invoice a new draft was made from. */
export class InvoiceDiscountTakeoverDto {
  @ApiProperty({ description: 'Number of the credited invoice.' })
  invoice_number!: string;

  @ApiProperty({ enum: DiscountType, enumName: 'DiscountType' })
  type!: DiscountType;

  @ApiProperty({
    type: String,
    example: '10.00',
    description: 'Percent, or EUR net for an amount.',
  })
  value!: string;

  @ApiProperty({
    description: 'False: it did not fit, the draft has no discount.',
  })
  taken_over!: boolean;
}

export class InvoiceWarrantyClaimDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: WarrantyClaimType, enumName: 'WarrantyClaimType' })
  type!: WarrantyClaimType;

  @ApiProperty({
    required: false,
    description: "The manufacturer's reference, once entered.",
  })
  external_reference?: string;
}

export class InvoiceResponseDto extends CustomerVehicleReferenceDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  invoice_number!: string | null;

  @ApiProperty({ type: String, required: false, example: 'RE-D-1042' })
  draft_number?: string;

  @ApiPropertyOptional({ description: 'Only on the detail read.' })
  has_e_invoice?: boolean;

  @ApiProperty({ enum: InvoiceStatus, enumName: 'InvoiceStatus' })
  status!: InvoiceStatus;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'Send back as `expectedUpdatedAt` when saving a draft.',
  })
  updatedAt?: string;

  @ApiProperty({
    type: [Number],
    required: false,
    example: [20, 13, 10, 0],
    description:
      'VAT rates a line of this invoice may carry (legal entity country, AUT-1607). Set on the detail response.',
  })
  allowed_tax_rates?: number[];

  @ApiProperty({
    type: String,
    required: false,
    example: '10000.00',
    description:
      'Draft of an Austrian seller: above this gross, a business recipient needs a UID to be issued. Set on the detail response.',
  })
  recipient_uid_threshold_gross?: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Site the invoice belongs to (AUT-2848). Payments are recorded at this site.',
  })
  site_id?: string | null;

  @ApiProperty({
    type: () => InvoiceSiteRefDto,
    required: false,
    nullable: true,
    description: 'Name of the invoice site, set on list and detail.',
  })
  site?: InvoiceSiteRefDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  sales_order_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  workshop_order_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_sale_id?: string | null;

  @ApiProperty({
    type: () => InvoiceSalesOrderRefDto,
    required: false,
    nullable: true,
    description: 'Origin sales order number, searchable in the list.',
  })
  sales_order?: InvoiceSalesOrderRefDto | null;

  @ApiProperty({
    type: () => InvoiceOrderRefDto,
    required: false,
    nullable: true,
    description: 'Origin workshop order number, searchable in the list.',
  })
  workshop_order?: InvoiceOrderRefDto | null;

  @ApiPropertyOptional({
    enum: InvoiceOrigin,
    enumName: 'InvoiceOrigin',
    nullable: true,
    description:
      'AUT-4537: set on a collective invoice, which has no single source order.',
  })
  origin?: InvoiceOrigin | null;

  @ApiPropertyOptional({
    type: () => [InvoiceCollectiveDeliveryDto],
    description:
      'AUT-4537: delivery notes of a collective invoice, by date and number. Only on the detail read.',
  })
  collective_deliveries?: InvoiceCollectiveDeliveryDto[];

  @ApiProperty({
    enum: CostBearer,
    enumName: 'CostBearer',
    required: false,
    description:
      'Who bears the invoiced lines (AUT-640). CUSTOMER unless split invoicing is on.',
  })
  cost_bearer?: CostBearer;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'The warranty claim all linked lines of the invoice share; null with several claims (see the items).',
  })
  warranty_claim_id?: string | null;

  @ApiPropertyOptional({
    type: () => [InvoiceWarrantyClaimDto],
    description:
      'AUT-4228: claims of the invoice and its lines, oldest first. Only on the detail read.',
  })
  warranty_claims?: InvoiceWarrantyClaimDto[];

  @ApiProperty()
  date!: Date;

  @ApiProperty()
  due_date!: Date;

  @ApiPropertyOptional({
    description:
      'True when the due date was set by hand; otherwise it is computed from the issue day.',
  })
  due_date_manual?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-11-30T00:00:00.000Z',
    description:
      'Supply (service) date or start of the supply period; PDF falls back to the invoice date when empty.',
  })
  supply_date_from?: Date | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-11-30T00:00:00.000Z',
    description: 'End of the supply period (equals the start for one day).',
  })
  supply_date_to?: Date | null;

  @ApiProperty({ type: String, example: '100.00' })
  total_net!: string;

  @ApiProperty({ type: String, example: '20.00' })
  total_tax!: string;

  @ApiProperty({ type: String, example: '120.00' })
  total_gross!: string;

  @ApiPropertyOptional({
    type: String,
    example: '50.00',
    description:
      'Settled payment total from the shared invoice balance calculation (omitted on drafts and cancelled invoices).',
  })
  paid_amount?: string;

  @ApiPropertyOptional({
    type: String,
    example: '0.00',
    description:
      'Written off (Skonto, small amount or bad debt) and not taken back; omitted like paid_amount.',
  })
  written_off_amount?: string;

  @ApiPropertyOptional({
    type: String,
    example: '70.00',
    description:
      'Remaining outstanding receivable amount after finalized credit notes and settled payments (omitted on drafts and cancelled invoices).',
  })
  outstanding_amount?: string;

  @ApiPropertyOptional({
    type: String,
    example: '120.00',
    description:
      'Total of finalized credit notes (omitted on drafts and cancelled invoices). Equal to total_gross means fully credited.',
  })
  credited_amount?: string;

  @ApiPropertyOptional({
    type: String,
    example: '161.40',
    description:
      'Customer credit: amount paid beyond gross minus finalized credit notes, to be refunded or offset outside ACP (omitted on drafts and cancelled invoices).',
  })
  customer_credit_amount?: string;

  @ApiPropertyOptional({
    enum: INVOICE_PAYMENT_STATES,
    enumName: 'InvoicePaymentState',
    description:
      'Payment state derived from paid and credited amounts, never stored (omitted on drafts and cancelled invoices).',
  })
  payment_state?: InvoicePaymentState;

  @ApiPropertyOptional({
    type: String,
    example: '0.01',
    description:
      'Frozen rounding adjustment included in the issued gross total.',
  })
  rounding_amount?: string;

  @ApiPropertyOptional({
    type: () => InvoiceDiscountSummaryDto,
    description:
      'Discount on the whole invoice, shown as its own row (AUT-3334).',
  })
  invoice_discount?: InvoiceDiscountSummaryDto;

  @ApiPropertyOptional({ type: [InvoiceTaxBucketDto] })
  tax_breakdown?: InvoiceTaxBucketDto[];

  @ApiPropertyOptional({
    type: String,
    example: '180.00',
    description:
      'Money paid in the name of the customer (AUT-4550): part of the totals, in no VAT bucket.',
  })
  pass_through_total?: string;

  @ApiPropertyOptional({
    example: '1210.00',
    description:
      'NoVA (AUT-4555): part of the totals, in no VAT bucket and no revenue.',
  })
  nova_total?: string;

  @ApiPropertyOptional({ type: InvoicePaymentTermsDto, nullable: true })
  payment_terms?: InvoicePaymentTermsDto | null;

  @ApiProperty({
    enum: InvoiceTaxMode,
    enumName: 'InvoiceTaxMode',
    required: false,
  })
  tax_mode?: InvoiceTaxMode;

  /** AUT-3330: the Steuerfall; DOMESTIC unless a person confirmed another one. */
  @ApiPropertyOptional({
    enum: InvoiceTaxCase,
    enumName: 'InvoiceTaxCase',
  })
  tax_case?: InvoiceTaxCase;

  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    required: false,
    nullable: true,
  })
  global_discount_type?: DiscountType | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  global_discount_value?: string | null;

  @ApiPropertyOptional({
    type: () => InvoiceDiscountTakeoverDto,
    description:
      'AUT-4829: discount taken over from the credited invoice. Drafts only, gone once the discount is changed.',
  })
  discount_takeover?: InvoiceDiscountTakeoverDto;

  @ApiProperty({ type: String, required: false, nullable: true })
  notes?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  internal_notes?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  pdf_generated_at?: Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  pdf_generation_error?: string | null;

  @ApiProperty({ type: [InvoiceItemResponseDto] })
  items!: InvoiceItemResponseDto[];

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Country-specific margin-scheme legal notice for on-screen invoice display.',
  })
  margin_scheme_legal_note?: string | null;
}

/** A row of the offset list: the invoice without its line items, which only the detail view carries (AUT-2538). */
export class InvoiceListEntryResponseDto extends OmitType(InvoiceResponseDto, [
  'items',
] as const) {
  @ApiPropertyOptional({
    description:
      'Unpaged list only: issued, neither e-mailed nor handed over (`UNSENT`).',
  })
  is_unsent?: boolean;
}

export class InvoiceCursorPageResponseDto {
  @ApiProperty({ type: () => [InvoiceResponseDto] })
  data!: InvoiceResponseDto[];

  @ApiProperty({ type: () => ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class InternalSettlementSummaryDto {
  @ApiProperty()
  lineCount!: number;

  @ApiProperty({ type: String, example: '120.00' })
  totalNet!: string;
}

export class CreateDraftInvoiceResponseDto extends InvoiceResponseDto {
  @ApiPropertyOptional({
    type: () => [InvoiceResponseDto],
    description:
      'All draft invoices created for the order (AUT-640, split invoicing ON): one per cost bearer and payer. The fields above describe the first (customer) invoice.',
  })
  invoices?: InvoiceResponseDto[];

  @ApiPropertyOptional({
    type: () => InternalSettlementSummaryDto,
    nullable: true,
    description:
      'Internal work of the order: no invoice, no number, not exported (AUT-640).',
  })
  internal_settlement?: InternalSettlementSummaryDto | null;
}

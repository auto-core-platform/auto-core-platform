import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CostBearer,
  CustomerBlockLevel,
  CustomerType,
  InvoiceLineKind,
  InvoiceStatus,
  LaborStandardTimeSource,
  PriceSource,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { LoanerBookingStatus, LoanerVehicleStatus } from '@prisma/client';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';

export class WorkshopCustomerSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: CustomerType })
  type!: CustomerType;

  @ApiProperty({ type: String, required: false, nullable: true })
  company_name?: string | null;

  @ApiProperty()
  first_name!: string;

  @ApiProperty()
  last_name!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  email?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  phone?: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  @ApiProperty({
    required: false,
    description:
      'AUT-2624: true when the email address is confirmed for order communication (the ready email needs it).',
  })
  contact_email_ok?: boolean;

  @ApiProperty({ required: false })
  requires_order_number?: boolean;

  @ApiProperty({ required: false })
  requires_approval?: boolean;
}

export class WorkshopBillToCustomerDto extends WorkshopCustomerSummaryDto {
  @ApiProperty({ enum: CustomerBlockLevel, required: false })
  block_level?: CustomerBlockLevel;

  @ApiProperty({ type: String, required: false, nullable: true })
  block_reason?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_street?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_zip?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_city?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  vat_id?: string | null;
}

export class WorkshopVehicleSummaryDto {
  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_type?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  fuel_type?: string | null;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  vin?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;
}

export class WorkshopInvoiceCreditNoteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  credit_number?: string | null;
}

export class WorkshopInvoiceSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  invoice_number?: string | null;

  @ApiProperty({ type: String, required: false, example: 'RE-D-1042' })
  draft_number?: string;

  @ApiProperty({ enum: InvoiceStatus, required: false })
  status?: InvoiceStatus;

  @ApiProperty({ enum: CostBearer, required: false })
  cost_bearer?: CostBearer;

  @ApiProperty({
    required: false,
    description:
      'AUT-4204: billing round of this invoice; the order field of the same name is the current round.',
  })
  billing_round?: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
    description:
      'AUT-4049: set when credit notes cover the whole invoice; the order can then be billed again.',
  })
  fully_credited_at?: Date | null;

  @ApiProperty({
    required: false,
    type: () => [WorkshopInvoiceCreditNoteDto],
    description: 'AUT-4049: finalized credit notes of this invoice.',
  })
  creditNotes?: WorkshopInvoiceCreditNoteDto[];

  @ApiProperty({
    required: false,
    type: () => [String],
    description: 'AUT-4962: the order lines this invoice bills.',
  })
  line_item_ids?: string[];
}

export class WorkshopTaskLineItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional({
    enum: InvoiceLineKind,
    nullable: true,
    description: 'AUT-644: core, deposit and exchange-part lines.',
  })
  line_kind?: InvoiceLineKind | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  linked_line_id?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  core_value_net?: string | null;

  @ApiProperty({ enum: WorkshopLineItemType })
  type!: WorkshopLineItemType;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      "The mechanic's own request text kept after linking a catalog article.",
  })
  requestedText?: string | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'AUT-4089: free-text part taken out of picking (external part or cost line).',
  })
  pickExcluded?: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Part number this line was ordered as before the supplier replaced it.',
  })
  replacesItemNo?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'List price of the replacement while the customer price stayed as agreed.',
  })
  replacementListPrice?: string | null;

  @ApiProperty()
  qty!: number;

  @ApiProperty({
    type: Number,
    required: false,
    description:
      'Quantity already staged or consumed (order detail and pick list); open to pick = qty - pickedQty.',
  })
  pickedQty?: number;

  @ApiProperty({
    type: Number,
    required: false,
    description:
      'Quantity currently staged in the job tote (order detail and pick list).',
  })
  stagedQty?: number;

  @ApiProperty({
    type: Number,
    required: false,
    description:
      'Quantity already consumed/issued from the job tote (order detail and pick list).',
  })
  consumedQty?: number;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Storage bin to return staged parts to: origin bin, else default bin (order detail and pick list).',
  })
  returnLocationId?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Display label of the return storage bin (order detail and pick list).',
  })
  returnLocationLabel?: string | null;

  @ApiProperty({
    type: Number,
    required: false,
    description:
      'Quantity still on order for this line, only when above zero (order detail and pick list).',
  })
  onOrderQty?: number;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'EAN of the linked catalog item (order detail and pick list); used to match scanner input.',
  })
  ean?: string | null;

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'OE numbers of the linked catalog item, upper case without separators (order detail and pick list); used to match scanner input.',
  })
  oemCodes?: string[];

  @ApiProperty()
  unitPrice!: number;

  @ApiProperty({
    type: Number,
    required: false,
    description: 'Line discount in percent (AUT-4354); absent without one.',
  })
  lineDiscountPercent?: number;

  @ApiPropertyOptional({ type: Number })
  lineDiscountAmount?: number;

  @ApiProperty({ enum: PriceSource, enumName: 'PriceSource', required: false })
  priceSource?: PriceSource;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Code of the parts price group that set the price.',
  })
  priceGroupCode?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Name of the rule that set the price; absent without one.',
  })
  priceRuleName?: string;

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'Set when the unit price is above 0 but below the purchase price (AUT-4066).',
  })
  belowCost?: boolean;

  @ApiProperty({ type: Number, required: false, nullable: true })
  grossUnitPrice?: number | null;

  @ApiProperty({
    type: Number,
    required: false,
    description: 'VAT rate of the line in percent (AUT-4368).',
  })
  taxRate?: number;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Reason for 0 % VAT, printed on the invoice.',
  })
  taxReason?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  catalogItemId?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Unit of the catalog item (order detail and pick list); decides whether fractional quantities can be picked.',
  })
  unit?: string;

  @ApiProperty({
    enum: WorkshopPartLineExecutionStatus,
    required: false,
    nullable: true,
  })
  partExecutionStatus?: WorkshopPartLineExecutionStatus | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'Part lines (order detail and pick list): true while this line keeps its task from being completed. Same rule as the server gate.',
  })
  blocksCompletion?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  laborOperationId?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  standardAw?: number | null;

  @ApiProperty({
    required: false,
    description:
      'LABOR line priced with a fixed price: qty counts units, standardAw holds the hours of one unit.',
  })
  isFixedPrice?: boolean;

  @ApiProperty({
    required: false,
    description: 'The line is given away on purpose.',
  })
  isFreeOfCharge?: boolean;

  @ApiProperty({
    type: String,
    required: false,
    description: 'Fitment note of the parts catalog.',
  })
  fitmentNotes?: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'When the fitment note was confirmed as checked.',
  })
  fitmentConfirmedAt?: string;

  @ApiProperty({
    enum: LaborStandardTimeSource,
    required: false,
    nullable: true,
    description: 'Where the labor time came from (vehicle, general, chosen).',
  })
  standardTimeSource?: LaborStandardTimeSource | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  actualHours?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  internalCostRate?: number | null;

  @ApiProperty({ enum: CostBearer, required: false, nullable: true })
  costBearer?: CostBearer | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  customerSharePct?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  packageVersionId?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Lines added by one package share this id.',
  })
  packageGroupId?: string | null;

  @ApiProperty({
    required: false,
    description:
      'ACP added this standard fee line and nobody changed it since.',
  })
  standardFeeAuto?: boolean;

  @ApiPropertyOptional({ enum: InvoiceLineKind, enumName: 'InvoiceLineKind' })
  lineKind?: InvoiceLineKind;

  @ApiPropertyOptional()
  linkedLineId?: string;

  @ApiPropertyOptional({
    description: 'AUT-644: the article is a starter battery.',
  })
  starterBattery?: boolean;

  @ApiPropertyOptional({
    description: 'AUT-644: actual core value entered for the line (DE).',
  })
  coreValueNet?: number;

  @ApiProperty({
    required: false,
    description: 'Standard fee behind a fee line.',
  })
  standardFeeId?: string;

  @ApiProperty({
    required: false,
    description: 'Reason of a deduction line (negative price).',
  })
  deductionReason?: string;

  @ApiProperty({
    required: false,
    description: 'Revenue account (group name) of a deduction line.',
  })
  revenueAccountName?: string;
}

export class WorkshopTaskResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  lineItemsVersion!: number;

  @ApiProperty({ enum: WorkshopTaskStatus })
  status!: WorkshopTaskStatus;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'When the task got its current status.',
  })
  status_changed_at?: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  mechanic_notes?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  mechanicNotes?: string | null;

  @ApiProperty()
  done!: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'AUT-4739: own mechanic of the task; null = the mechanic of the order.',
  })
  mechanic_id?: string | null;

  @ApiProperty({ enum: CostBearer, required: false })
  cost_bearer?: CostBearer;

  @ApiProperty({ type: String, required: false, nullable: true })
  warranty_claim_id?: string | null;

  @ApiProperty({
    required: false,
    description:
      'AUT-4590: created from a recall or service campaign, so the manufacturer normally pays.',
  })
  from_recall?: boolean;

  @ApiProperty({
    required: false,
    description: 'AUT-3204: §57a inspection task, independent of the title.',
  })
  is_pickerl?: boolean;

  @ApiProperty({
    required: false,
    description:
      'AUT-3886: the customer cannot decline this task on its own in an estimate.',
  })
  is_mandatory?: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
    description:
      'AUT-3886: the customer declined this task in a partial approval.',
  })
  customer_declined_at?: Date | null;

  @ApiProperty({
    required: false,
    description:
      'Order detail and order-edit responses: the task carries the §57a preparation checklist.',
  })
  has_pickerl_checklist?: boolean;

  @ApiProperty({ type: [WorkshopTaskLineItemResponseDto], required: false })
  line_items?: WorkshopTaskLineItemResponseDto[];

  @ApiProperty({ type: [WorkshopTaskLineItemResponseDto] })
  lineItems!: WorkshopTaskLineItemResponseDto[];

  @ApiProperty({
    required: false,
    description:
      'Closed clocked time of the task in hours (AUT-2468). Order and order-edit responses; display, never billed. Feeds labor_summary.totals.actual_hours when no actual hours were entered; efficiency and cost use manual hours only.',
  })
  trackedHours?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Start times of the running clocked entries of the task (AUT-4060). Not part of trackedHours; clients count them up to now.',
  })
  runningStartedAt?: string[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class WorkshopLaborSummaryLineDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  task_id!: string;

  @ApiProperty()
  revenue!: number;

  @ApiProperty({ type: Number, required: false, nullable: true })
  cost?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  margin?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  efficiency?: number | null;
}

export class WorkshopLaborSummaryTotalsDto {
  @ApiProperty()
  revenue!: number;

  @ApiProperty({ type: Number, required: false, nullable: true })
  cost?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  margin?: number | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  margin_percent?: number | null;

  @ApiProperty()
  standard_hours!: number;

  @ApiProperty()
  actual_hours!: number;

  @ApiProperty({ type: Number, required: false, nullable: true })
  efficiency?: number | null;
}

export class WorkshopLaborSummaryDto {
  @ApiProperty({ type: [WorkshopLaborSummaryLineDto] })
  line_items!: WorkshopLaborSummaryLineDto[];

  @ApiProperty({ type: () => WorkshopLaborSummaryTotalsDto })
  totals!: WorkshopLaborSummaryTotalsDto;

  @ApiProperty()
  has_cost_data!: boolean;
}

export class WorkshopOrderLoanerBookingSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: LoanerBookingStatus })
  status!: LoanerBookingStatus;

  @ApiProperty()
  plannedFrom!: Date;

  @ApiProperty()
  plannedTo!: Date;

  @ApiProperty()
  loanerVehicleId!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ type: String, nullable: true })
  vehicleMake!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vehicleModel!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vehiclePlate!: string | null;

  @ApiProperty({ enum: LoanerVehicleStatus })
  loanerVehicleStatus!: LoanerVehicleStatus;
}

import { ApiProperty } from '@nestjs/swagger';
import {
  PurchaseInvoiceHoldReason,
  PurchaseInvoiceStatus,
  PurchaseCostType,
  PurchaseShortageChoice,
  PurchaseTaxCode,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { PurchaseInvoiceHoldDto } from './purchase-invoice-hold.dto.js';
import { VendorResponseDto } from '../../vendor/dto/vendor-response.dto.js';

export class PurchaseInvoiceLinePurchaseOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;
}

export class PurchaseInvoiceLinePurchaseOrderItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  purchase_order_id!: string;

  @ApiProperty({ type: String, nullable: true, example: '17.00' })
  unit_cost!: string | null;

  @ApiProperty({ type: () => PurchaseInvoiceLinePurchaseOrderDto })
  purchase_order!: PurchaseInvoiceLinePurchaseOrderDto;
}

export class PurchaseInvoiceLineVehicleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  purchase_number!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;
}

export class PurchaseInvoiceDifferenceDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The order line; null when the line names a car.',
  })
  purchaseOrderItemId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'AUT-4881: the car purchase whose price the line differs from, up or down; null for goods.',
  })
  vehiclePurchaseId!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, example: '4' })
  shortageQuantity!: string;

  @ApiProperty({ type: String, example: '2.00' })
  priceExcess!: string;

  @ApiProperty()
  goodsCanFollow!: boolean;
}

export class PurchaseInvoiceLineResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  purchase_invoice_id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  purchase_order_item_id?: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceLinePurchaseOrderItemDto,
    required: false,
    nullable: true,
  })
  purchase_order_item?: PurchaseInvoiceLinePurchaseOrderItemDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_purchase_id?: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceLineVehicleDto,
    required: false,
    nullable: true,
    description: 'The received car this line bills (AUT-4881).',
  })
  vehicle_purchase?: PurchaseInvoiceLineVehicleDto | null;

  @ApiProperty({
    required: false,
    description:
      'A higher price was accepted after the car was sold under the margin scheme: check the tax (AUT-4881).',
  })
  tax_check_required?: boolean;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, example: '1.00' })
  quantity!: string;

  @ApiProperty({ type: String, example: '10.00' })
  unit_price!: string;

  @ApiProperty()
  tax_rate!: number;

  @ApiProperty({ enum: PurchaseTaxCode, enumName: 'PurchaseTaxCode' })
  tax_code!: PurchaseTaxCode;

  @ApiProperty({ type: Number, required: false, nullable: true })
  export_tax_rate?: number | null;

  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    required: false,
    nullable: true,
  })
  cost_type?: PurchaseCostType | null;

  @ApiProperty({ type: String, example: '10.00' })
  line_total!: string;

  @ApiProperty({
    required: false,
    description: 'Rounding to the total on the document; no VAT.',
  })
  is_rounding?: boolean;

  @ApiProperty({
    type: 'integer',
    required: false,
    nullable: true,
    description:
      'Number of the line in the linked e-invoice; null = not from the file (AUT-4302).',
  })
  e_invoice_line_no?: number | null;

  @ApiProperty({
    required: false,
    description:
      'The order line, or none, must still be chosen before posting (AUT-4302).',
  })
  assignment_open?: boolean;

  @ApiProperty({
    type: String,
    required: false,
    example: '4',
    description: 'Billed goods of this line that are not delivered yet.',
  })
  missing_quantity?: string;

  @ApiProperty({
    enum: PurchaseShortageChoice,
    enumName: 'PurchaseShortageChoice',
    required: false,
    nullable: true,
  })
  shortage_choice?: PurchaseShortageChoice | null;
}

export class PurchaseInvoicePaymentUserDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  firstName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastName!: string | null;

  @ApiProperty()
  email!: string;
}

export class PurchaseInvoicePaymentCreditNoteDto {
  @ApiProperty()
  credit_number!: string;
}

export class PurchaseInvoicePaymentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, example: '2026-12-06T00:00:00.000Z' })
  paid_at!: Date;

  @ApiProperty({ type: String, example: '100.00' })
  amount!: string;

  @ApiProperty({ type: String, example: '0.00' })
  discount_amount!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  note?: string | null;

  @ApiProperty({
    required: false,
    description: 'Recorded although the bill was marked "do not pay".',
  })
  despite_hold?: boolean;

  @ApiProperty({
    type: () => PurchaseInvoicePaymentUserDto,
    required: false,
    nullable: true,
  })
  recorded_by_user?: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({
    type: () => PurchaseInvoicePaymentCreditNoteDto,
    required: false,
    nullable: true,
    description: 'Set when the row is a supplier credit offset (AUT-2779).',
  })
  vendor_credit_note?: PurchaseInvoicePaymentCreditNoteDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancelled_at?: Date | null;

  @ApiProperty({
    type: () => PurchaseInvoicePaymentUserDto,
    required: false,
    nullable: true,
  })
  cancelled_by_user?: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancel_reason?: string | null;

  @ApiProperty()
  createdAt!: Date;
}

export class PurchaseInvoiceHoldHistoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: PurchaseInvoiceHoldReason,
    enumName: 'PurchaseInvoiceHoldReason',
  })
  reason!: PurchaseInvoiceHoldReason;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '200.00' })
  amount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  hold_until!: Date | null;

  @ApiProperty()
  created_at!: Date;

  @ApiProperty({ type: () => PurchaseInvoicePaymentUserDto, nullable: true })
  created_by_user!: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, nullable: true })
  released_at!: Date | null;

  @ApiProperty({ type: () => PurchaseInvoicePaymentUserDto, nullable: true })
  released_by_user!: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, nullable: true })
  release_note!: string | null;
}

export class PurchaseInvoiceDocumentResponseDto {
  @ApiProperty()
  filename!: string;

  @ApiProperty({ enum: ['application/pdf', 'image/jpeg', 'image/png'] })
  contentType!: string;

  @ApiProperty()
  sizeBytes!: number;

  @ApiProperty({ type: String, example: '2026-12-09T10:00:00.000Z' })
  uploadedAt!: Date;

  @ApiProperty({
    required: false,
    description: 'Handed in after posting (AUT-3266).',
  })
  addedAfterPosting?: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Person who handed it in after posting.',
  })
  addedBy?: string | null;
}

export class PurchaseInvoiceRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  invoice_number?: string | null;

  @ApiProperty()
  vendor_invoice_number!: string;

  @ApiProperty({ required: false })
  invoice_date?: Date;
}

export class PurchaseInvoiceBankMismatchDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Stored IBAN of the supplier, masked; null = none stored.',
  })
  vendor_iban!: string | null;

  @ApiProperty({
    type: [String],
    description: 'IBANs in the file that are not the stored one, masked.',
  })
  unknown_ibans!: string[];
}

export class PurchaseInvoiceEInvoiceDto {
  @ApiProperty()
  receipt_id!: string;

  @ApiProperty({ type: String, nullable: true, example: '119.00' })
  file_total!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '0.01',
    description: 'File total minus bill total.',
  })
  difference!: string | null;

  @ApiProperty({
    enum: ['NONE', 'ROUNDING', 'REASON_REQUIRED'],
    description:
      'What posting needs: nothing, `roundToDocumentTotal` or `totalDifferenceReason`.',
  })
  difference_kind!: 'NONE' | 'ROUNDING' | 'REASON_REQUIRED';

  @ApiProperty({ type: String, nullable: true, example: '0.00' })
  prepaid_amount!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '119.00' })
  payable_amount!: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceBankMismatchDto,
    nullable: true,
    description:
      'Set when the file names an account the supplier record lacks.',
  })
  bank_mismatch!: PurchaseInvoiceBankMismatchDto | null;
}

export class PurchaseInvoiceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: 'integer',
    required: false,
    description: 'AUT-3259: send back as `expectedRevision` when saving.',
  })
  draft_revision?: number;

  @ApiProperty()
  vendor_id!: string;

  @ApiProperty({ type: () => VendorResponseDto })
  vendor!: VendorResponseDto;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    format: 'uuid',
  })
  legal_entity_id?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Internal ER-YYYY-NNNN number, assigned when the bill is posted.',
  })
  invoice_number?: string | null;

  @ApiProperty()
  vendor_invoice_number!: string;

  @ApiProperty({
    enum: PurchaseInvoiceStatus,
    enumName: 'PurchaseInvoiceStatus',
  })
  status!: PurchaseInvoiceStatus;

  @ApiProperty()
  invoice_date!: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    required: false,
    description: 'AUT-4613 posting date; null = the bill date.',
  })
  posting_date?: Date | null;

  @ApiProperty()
  due_date!: Date;

  @ApiProperty({ type: String, nullable: true, required: false })
  skonto_deadline?: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    example: '2.00',
  })
  skonto_percent?: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    example: '2.00',
    description:
      'Skonto still to be had while the deadline runs (list rows only); null after a payment.',
  })
  skonto_amount?: string | null;

  @ApiProperty({ type: String, example: '100.00' })
  total_amount!: string;

  @ApiProperty({
    type: String,
    example: '100.00',
    required: false,
    nullable: true,
    description: 'Gross total printed on the paper bill (null = not entered).',
  })
  document_total?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Why the bill was posted although its total differs from its e-invoice (AUT-4302).',
  })
  total_difference_reason?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Received e-invoice of this bill (AUT-4302).',
  })
  supplier_e_invoice_receipt_id?: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceEInvoiceDto,
    required: false,
    nullable: true,
    description: 'Totals and warnings of the linked e-invoice (detail only).',
  })
  e_invoice?: PurchaseInvoiceEInvoiceDto | null;

  @ApiProperty({ type: String, example: '0.00' })
  paid_amount!: string;

  @ApiProperty({ type: String, example: '100.00' })
  open_amount!: string;

  @ApiProperty({
    type: () => PurchaseInvoiceHoldDto,
    required: false,
    nullable: true,
    description: 'Active "do not pay" mark (AUT-4911).',
  })
  hold?: PurchaseInvoiceHoldDto | null;

  @ApiProperty({
    required: false,
    description: 'The mark ran past its last day and is undecided (detail).',
  })
  hold_expired?: boolean;

  @ApiProperty({
    required: false,
    description: 'A supplier credit arrived after the mark (detail).',
  })
  hold_credit_received?: boolean;

  @ApiProperty({
    type: () => [PurchaseInvoiceHoldHistoryDto],
    required: false,
    description: 'All marks of the bill, oldest first (detail).',
  })
  holds?: PurchaseInvoiceHoldHistoryDto[];

  @ApiProperty({
    type: String,
    required: false,
    example: '83.33',
    description: 'Net total of the lines (list rows only).',
  })
  net_amount?: string;

  @ApiProperty({
    type: String,
    required: false,
    example: '16.67',
    description: 'VAT: total minus net (list rows only).',
  })
  tax_amount?: string;

  @ApiProperty({ type: [PurchaseInvoiceLineResponseDto] })
  lines!: PurchaseInvoiceLineResponseDto[];

  @ApiProperty({
    type: () => PurchaseInvoicePaymentUserDto,
    required: false,
    nullable: true,
    description: 'Who entered the bill (detail only).',
  })
  created_by_user?: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  posted_at?: Date | null;

  @ApiProperty({
    type: () => PurchaseInvoicePaymentUserDto,
    required: false,
    nullable: true,
    description: 'Who posted the bill (detail only).',
  })
  posted_by_user?: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancelled_at?: Date | null;

  @ApiProperty({
    type: () => PurchaseInvoicePaymentUserDto,
    required: false,
    nullable: true,
  })
  cancelled_by_user?: PurchaseInvoicePaymentUserDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancel_reason?: string | null;

  @ApiProperty({
    type: [PurchaseInvoicePaymentResponseDto],
    required: false,
    description: 'Payment history (detail only).',
  })
  payments?: PurchaseInvoicePaymentResponseDto[];

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Upload time of the original document; null means none (AUT-3266).',
  })
  document_uploaded_at?: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceDocumentResponseDto,
    required: false,
    nullable: true,
    description: 'Original supplier document (detail only).',
  })
  document?: PurchaseInvoiceDocumentResponseDto | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Original bill reversed by this counter-entry (AUT-2878).',
  })
  reverses_invoice_id?: string | null;

  @ApiProperty({
    type: () => PurchaseInvoiceRefDto,
    required: false,
    nullable: true,
    description: 'Summary of the reversed bill (detail only).',
  })
  reverses_invoice?: PurchaseInvoiceRefDto | null;

  @ApiProperty({
    type: () => [PurchaseInvoiceRefDto],
    required: false,
    description: 'Counter-entries reversing this bill (detail only).',
  })
  reversals?: PurchaseInvoiceRefDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'Billed goods are not delivered yet (list rows only).',
  })
  has_missing_goods?: boolean;

  @ApiProperty({
    type: () => [PurchaseInvoiceDifferenceDto],
    required: false,
    description: 'Differences a draft must decide before posting (detail).',
  })
  differences?: PurchaseInvoiceDifferenceDto[];

  @ApiProperty({ type: String, required: false, example: '48.00' })
  expected_credit_total?: string;

  @ApiProperty({
    type: String,
    required: false,
    example: '48.00',
    description: 'Expected credit no supplier credit covers yet (detail).',
  })
  expected_credit_open?: string;
}

export class PurchaseInvoicePaginatedResponseDto {
  @ApiProperty({ type: [PurchaseInvoiceResponseDto] })
  data!: PurchaseInvoiceResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class PurchaseInvoiceCursorPageResponseDto {
  @ApiProperty({ type: [PurchaseInvoiceResponseDto] })
  data!: PurchaseInvoiceResponseDto[];

  @ApiProperty({ type: () => ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class LinkableVehiclePurchaseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  purchase_number!: string;

  @ApiProperty({ example: 'VW Golf' })
  vehicle!: string;

  @ApiProperty({ type: String, nullable: true })
  seller_invoice_number!: string | null;

  @ApiProperty({
    type: String,
    required: false,
    example: '29750.00',
    description: 'Only for callers who may see vehicle costs.',
  })
  purchase_price?: string;

  @ApiProperty({
    enum: VehiclePurchaseTaxBasis,
    nullable: true,
  })
  tax_basis!: VehiclePurchaseTaxBasis | null;
}

export class UnbilledReceiptDeliveryDto {
  @ApiProperty({ example: '2026-11-28' })
  receivedOn!: string;

  @ApiProperty({ type: String, nullable: true })
  deliveryNoteNumber!: string | null;

  @ApiProperty()
  quantity!: number;
}

export class UnbilledReceiptItemDto {
  @ApiProperty()
  purchaseOrderItemId!: string;

  @ApiProperty()
  purchaseOrderId!: string;

  @ApiProperty()
  purchaseOrderNumber!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Site of the order; null for orders without a site.',
  })
  siteName!: string | null;

  @ApiProperty()
  catalogItemId!: string;

  @ApiProperty()
  catalogItemName!: string;

  @ApiProperty()
  quantityReceived!: number;

  @ApiProperty()
  quantityInvoiced!: number;

  @ApiProperty({
    description: 'Billed without the lines of the bill being edited.',
  })
  quantityBilledElsewhere!: number;

  @ApiProperty()
  quantityPending!: number;

  @ApiProperty({
    description:
      'Ordered, not yet delivered and not billed (bill before goods).',
  })
  quantityAwaited!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Order unit cost; null while the order line has no price.',
  })
  lastUnitCost!: number | null;

  @ApiProperty({
    description:
      'Received without a price: lastUnitCost is only an estimate until a bill sets it.',
  })
  priceEstimated!: boolean;

  @ApiProperty({
    type: [String],
    description: 'Delivery note numbers of the receipts of this line.',
  })
  deliveryNoteNumbers!: string[];

  @ApiProperty({
    type: [UnbilledReceiptDeliveryDto],
    description:
      'Receipts of this line that are not reversed, oldest first. Goods received without a receipt document are missing here.',
  })
  deliveries!: UnbilledReceiptDeliveryDto[];

  @ApiProperty({ description: 'Catalog unit of the item (pcs, l, m, kg, set)' })
  unit!: string;
}

export class PurchaseInvoiceSummaryBucketDto {
  @ApiProperty({ minimum: 0 })
  count!: number;

  @ApiProperty({ type: String, example: '763.20' })
  amount!: string;
}

export class PurchaseInvoiceSummaryResponseDto {
  @ApiProperty({ type: () => PurchaseInvoiceSummaryBucketDto })
  open!: PurchaseInvoiceSummaryBucketDto;

  @ApiProperty({ type: () => PurchaseInvoiceSummaryBucketDto })
  overdue!: PurchaseInvoiceSummaryBucketDto;

  @ApiProperty({ type: () => PurchaseInvoiceSummaryBucketDto })
  due_soon!: PurchaseInvoiceSummaryBucketDto;

  @ApiProperty({ type: () => PurchaseInvoiceSummaryBucketDto })
  skonto!: PurchaseInvoiceSummaryBucketDto;

  @ApiProperty({ type: () => PurchaseInvoiceSummaryBucketDto })
  pay_week!: PurchaseInvoiceSummaryBucketDto;

  @ApiProperty({
    type: () => PurchaseInvoiceSummaryBucketDto,
    description: 'Part of `open` marked "do not pay" (AUT-4911).',
  })
  held!: PurchaseInvoiceSummaryBucketDto;
}

export class PurchaseTaxPolicyResponseDto {
  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({
    type: [Number],
    description:
      'VAT rates a domestic bill line may carry, standard rate first.',
  })
  allowedRates!: number[];

  @ApiProperty({ description: 'Standard rate preselected for new lines.' })
  defaultRate!: number;
}

export class PurchasePostingLockResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-01-31',
    description:
      'Last locked day (yyyy-MM-dd), or null when nothing is locked.',
  })
  lockDay!: string | null;
}

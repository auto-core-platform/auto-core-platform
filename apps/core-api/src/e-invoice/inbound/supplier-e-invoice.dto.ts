import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PurchaseInvoiceStatus,
  PurchaseTaxCode,
  SupplierEInvoiceStatus,
} from '@prisma/client';
import {
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  LINE_MATCH_REASONS,
  type LineMatchReason,
} from './supplier-e-invoice-match.js';
import {
  CONFIRM_CODES,
  type ConfirmCode,
} from './supplier-e-invoice-relations.js';
import { SUPPLIER_E_INVOICE_FINDING_CODES } from './supplier-e-invoice-rules.js';

export class UploadSupplierEInvoicesDto {
  /** The receiving company; one of the companies of the caller's sites. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  legalEntityId!: string;
}

export class SupplierEInvoiceListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  cursor?: string;

  @ApiPropertyOptional({ description: 'Default 50, at most 100.' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  limit?: string;
}

export class SupplierEInvoiceDetailQueryDto {
  @ApiPropertyOptional({
    description:
      'Vendor for the warnings and confirmations, instead of the suggested one.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  vendorId?: string;
}

export class CreateSupplierEInvoiceDraftDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  vendorId!: string;

  @ApiPropertyOptional({
    enum: CONFIRM_CODES,
    isArray: true,
    description: 'Warnings that the person has confirmed.',
  })
  @IsOptional()
  @IsArray()
  @IsIn(CONFIRM_CODES, { each: true })
  confirm?: ConfirmCode[];
}

export class AttachSupplierEInvoiceDto extends CreateSupplierEInvoiceDraftDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  purchaseInvoiceId!: string;
}

export class SupplierEInvoiceBillRefDto {
  @ApiProperty()
  purchaseInvoiceId!: string;
}

export class SupplierEInvoiceUploaderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

/** What the file claims; not checked against vendors or purchase bills. */
export class SupplierEInvoiceFactsDto {
  @ApiProperty({ type: String, nullable: true })
  invoiceNumber!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2027-01-15' })
  issueDate!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '380' })
  typeCode!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'EUR' })
  currency!: string | null;

  @ApiProperty({ type: String, nullable: true })
  guidelineId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sellerName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sellerVatId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sellerTaxNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  buyerName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  buyerVatId!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '119.00' })
  grandTotal!: string | null;
}

export class SupplierEInvoiceFindingDto {
  @ApiProperty({ enum: SUPPLIER_E_INVOICE_FINDING_CODES })
  code!: (typeof SUPPLIER_E_INVOICE_FINDING_CODES)[number];

  @ApiProperty({ enum: ['error', 'warning'] })
  severity!: 'error' | 'warning';

  @ApiPropertyOptional({
    description:
      'Rule of the validator for RULE_FAILED, the reason for CONTENT_UNSUPPORTED.',
  })
  ruleId?: string;

  @ApiPropertyOptional({
    description: 'The earlier receipt, for REFERENCE_CONFLICT.',
  })
  receiptId?: string;
}

export class SupplierEInvoiceValidationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['ACCEPT', 'REJECT'] })
  outcome!: string;

  @ApiProperty()
  profileCode!: string;

  @ApiProperty()
  profileVersion!: string;

  @ApiProperty()
  toolVersion!: string;

  @ApiProperty()
  bundleVersion!: string;

  @ApiProperty()
  bundleSha256!: string;

  @ApiProperty()
  contentSha256!: string;

  @ApiProperty()
  reportSha256!: string;

  @ApiProperty({ type: [String] })
  ruleIds!: string[];

  @ApiProperty()
  checkedAt!: string;
}

export class SupplierEInvoiceSellerMismatchDto {
  @ApiProperty()
  fileVatId!: string;

  @ApiProperty()
  vendorVatId!: string;
}

export class SupplierEInvoiceBankMismatchDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Stored IBAN of the vendor, masked; null = none stored.',
  })
  vendorIban!: string | null;

  @ApiProperty({
    type: [String],
    description: 'IBANs in the file that are not the stored one, masked.',
  })
  unknownIbans!: string[];
}

/** Active bill of the same seller with the number of the file. */
export class SupplierEInvoiceExistingBillDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  vendorId!: string;

  @ApiProperty()
  vendorName!: string;

  @ApiProperty()
  vendorInvoiceNumber!: string;

  @ApiProperty({ enum: Object.values(PurchaseInvoiceStatus) })
  status!: PurchaseInvoiceStatus;

  @ApiProperty({ example: '2027-01-15' })
  invoiceDate!: string;

  @ApiProperty({ example: '119.00' })
  totalAmount!: string;

  @ApiProperty({ description: 'False when the file does not fit this bill.' })
  attachable!: boolean;
}

export class SupplierEInvoiceReceiptDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty({ enum: Object.values(SupplierEInvoiceStatus) })
  status!: SupplierEInvoiceStatus;

  @ApiProperty({ enum: ['UPLOAD'] })
  source!: string;

  @ApiProperty()
  filename!: string;

  @ApiProperty({ enum: ['application/pdf', 'application/xml'] })
  mediaType!: string;

  @ApiProperty()
  sizeBytes!: number;

  @ApiProperty()
  sha256!: string;

  @ApiProperty()
  uploadedAt!: string;

  @ApiProperty({ type: SupplierEInvoiceUploaderDto })
  uploadedBy!: SupplierEInvoiceUploaderDto;

  @ApiProperty({ description: 'False for a PDF without an invoice inside.' })
  hasXml!: boolean;

  @ApiProperty({ type: String, enum: ['CII', 'UBL'], nullable: true })
  syntax!: string | null;

  @ApiProperty({ type: String, nullable: true })
  profileCode!: string | null;

  @ApiProperty({ type: String, nullable: true })
  profileVersion!: string | null;

  @ApiProperty({ type: SupplierEInvoiceFactsDto })
  facts!: SupplierEInvoiceFactsDto;

  @ApiProperty({ type: [SupplierEInvoiceFindingDto] })
  findings!: SupplierEInvoiceFindingDto[];

  @ApiProperty({ type: [SupplierEInvoiceValidationDto] })
  validations!: SupplierEInvoiceValidationDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The active purchase bill of this file.',
  })
  purchaseInvoiceId!: string | null;

  @ApiProperty({ description: 'False when the lines were not read yet.' })
  hasContent!: boolean;

  @ApiProperty({ enum: ['ONE', 'NONE', 'SEVERAL'] })
  vendorSuggestion!: 'ONE' | 'NONE' | 'SEVERAL';

  @ApiProperty({ type: String, nullable: true })
  suggestedVendorId!: string | null;

  @ApiProperty({
    type: () => SupplierEInvoiceSellerMismatchDto,
    nullable: true,
  })
  sellerMismatch!: SupplierEInvoiceSellerMismatchDto | null;

  @ApiProperty({ type: () => SupplierEInvoiceBankMismatchDto, nullable: true })
  bankMismatch!: SupplierEInvoiceBankMismatchDto | null;

  @ApiProperty({ type: String, nullable: true, example: '0.00' })
  prepaidAmount!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '119.00' })
  payableAmount!: string | null;

  @ApiProperty({ type: () => SupplierEInvoiceExistingBillDto, nullable: true })
  existingBill!: SupplierEInvoiceExistingBillDto | null;

  @ApiProperty({
    enum: CONFIRM_CODES,
    isArray: true,
    description: 'What a new draft needs confirmed.',
  })
  draftConfirmations!: ConfirmCode[];

  @ApiProperty({
    enum: CONFIRM_CODES,
    isArray: true,
    description: 'What attaching to the existing bill needs confirmed.',
  })
  attachConfirmations!: ConfirmCode[];
}

export class SupplierEInvoiceListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: Object.values(SupplierEInvoiceStatus) })
  status!: SupplierEInvoiceStatus;

  @ApiProperty()
  filename!: string;

  @ApiProperty()
  receivedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  sellerName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  invoiceNumber!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2027-01-15' })
  issueDate!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '119.00' })
  grandTotal!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'EUR' })
  currency!: string | null;

  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty({ type: [String] })
  findingCodes!: string[];
}

export class SupplierEInvoiceListDto {
  @ApiProperty({ type: [SupplierEInvoiceListItemDto] })
  items!: SupplierEInvoiceListItemDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class SupplierEInvoiceTaxDifferenceDto {
  @ApiProperty({ enum: Object.values(PurchaseTaxCode) })
  fileCode!: PurchaseTaxCode;

  @ApiProperty({ example: '19' })
  fileRate!: string;

  @ApiProperty({ enum: Object.values(PurchaseTaxCode) })
  expectedCode!: PurchaseTaxCode;

  @ApiProperty({ example: '20' })
  expectedRate!: string;
}

export class SupplierEInvoiceComparisonLineDto {
  @ApiProperty({ description: 'The `e_invoice_line_no` of the bill line.' })
  lineNo!: number;

  @ApiProperty({
    type: String,
    enum: LINE_MATCH_REASONS,
    nullable: true,
    description: 'Why no order line was chosen.',
  })
  reason!: LineMatchReason | null;

  @ApiProperty({
    type: [String],
    description: 'Order lines to choose from, for an open line.',
  })
  candidateItemIds!: string[];

  @ApiProperty({ type: String, nullable: true })
  fileQuantity!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'H87' })
  fileUnitCode!: string | null;

  @ApiProperty({ example: '100.00' })
  fileNetAmount!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Received and not on another bill, in the unit of the order.',
  })
  deliveredQuantity!: string | null;

  @ApiProperty({ type: String, nullable: true })
  orderedUnitPrice!: string | null;

  @ApiProperty({
    type: () => SupplierEInvoiceTaxDifferenceDto,
    nullable: true,
    description: 'Null when the file has the usual tax of this vendor.',
  })
  tax!: SupplierEInvoiceTaxDifferenceDto | null;
}

export class SupplierEInvoiceComparisonDto {
  @ApiProperty({ type: [SupplierEInvoiceComparisonLineDto] })
  lines!: SupplierEInvoiceComparisonLineDto[];
}

export class SupplierEInvoiceUploadResultDto {
  @ApiProperty()
  filename!: string;

  @ApiProperty({ enum: ['RECEIVED', 'DUPLICATE', 'REJECTED'] })
  outcome!: 'RECEIVED' | 'DUPLICATE' | 'REJECTED';

  @ApiPropertyOptional({ description: 'Why the file was not received.' })
  errorCode?: string;

  @ApiPropertyOptional({ type: SupplierEInvoiceReceiptDto })
  receipt?: SupplierEInvoiceReceiptDto;
}

export class SupplierEInvoiceUploadResponseDto {
  /** One entry per file, in upload order. */
  @ApiProperty({ type: [SupplierEInvoiceUploadResultDto] })
  results!: SupplierEInvoiceUploadResultDto[];
}

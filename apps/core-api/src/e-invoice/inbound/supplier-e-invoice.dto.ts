import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SupplierEInvoiceStatus } from '@prisma/client';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { SUPPLIER_E_INVOICE_FINDING_CODES } from './supplier-e-invoice-rules.js';

export class UploadSupplierEInvoicesDto {
  /** The receiving company; one of the companies of the caller's sites. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  legalEntityId!: string;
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
    description: 'Rule of the validator, for RULE_FAILED.',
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

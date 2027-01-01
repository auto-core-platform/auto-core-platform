import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Min,
  MinLength,
} from 'class-validator';

import { IsCalendarDate } from '../../../common/validation/calendar-date.js';
import { ACCOUNTING_EXPORT_DOCUMENT_KINDS } from '../accounting-export-codes.js';
import {
  ACCOUNTING_EXPORT_WITHDRAW_REASONS,
  type AccountingExportWithdrawReason,
} from '../accounting-export-withdraw.js';
import type { AccountingExportDocumentKind } from '../accounting-export.types.js';

export class PreviewAccountingExportDto {
  @ApiProperty()
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ example: '2026-01-01' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateFrom!: string;

  @ApiProperty({ example: '2026-01-31' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateTo!: string;
}

export class GenerateAccountingExportDto extends PreviewAccountingExportDto {
  @ApiProperty()
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  previewHash!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  profileVersion!: number;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  acknowledgeOverlap?: boolean;
}

export class WithdrawAccountingExportDto {
  @ApiProperty({ enum: ACCOUNTING_EXPORT_WITHDRAW_REASONS })
  @IsIn([...ACCOUNTING_EXPORT_WITHDRAW_REASONS])
  reason!: AccountingExportWithdrawReason;
}

export class AccountingExportBlockedLineDto {
  @ApiProperty()
  itemId!: string;

  @ApiProperty({ description: '1-based position on the document.' })
  lineNumber!: number;

  @ApiProperty()
  description!: string;

  @ApiPropertyOptional({
    description: 'Invoice of the line, when the blocked document is a payment.',
  })
  invoiceId?: string;
}

export class AccountingExportBlockerDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiPropertyOptional()
  documentId?: string;

  @ApiPropertyOptional({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  documentKind?: AccountingExportDocumentKind;

  @ApiPropertyOptional({ type: String, nullable: true })
  documentNumber?: string | null;

  @ApiPropertyOptional({ type: AccountingExportBlockedLineDto })
  line?: AccountingExportBlockedLineDto;
}

export class AccountingExportTotalsBucketDto {
  @ApiProperty()
  account!: string;

  @ApiProperty()
  taxRate!: string;

  @ApiProperty()
  net!: string;

  @ApiProperty()
  tax!: string;

  @ApiProperty()
  gross!: string;
}

export class AccountingExportDocumentRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  kind!: AccountingExportDocumentKind;

  @ApiProperty({ type: String, nullable: true })
  number!: string | null;

  @ApiProperty({ example: '2026-01-15' })
  date!: string;
}

export class AccountingExportChangesDto {
  @ApiProperty({ type: [AccountingExportDocumentRefDto] })
  added!: AccountingExportDocumentRefDto[];

  @ApiProperty({ type: [AccountingExportDocumentRefDto] })
  changed!: AccountingExportDocumentRefDto[];

  @ApiProperty({ type: [AccountingExportDocumentRefDto] })
  cancelled!: AccountingExportDocumentRefDto[];
}

export class AccountingExportOverlapSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  dateFrom!: string;

  @ApiProperty()
  dateTo!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  fileSha256!: string;

  @ApiProperty()
  documentCount!: number;

  @ApiPropertyOptional({
    type: AccountingExportChangesDto,
    nullable: true,
    description:
      'Differences since this run; null without access to all its sites.',
  })
  changesSinceRun?: AccountingExportChangesDto | null;
}

export class AccountingExportLeftOutDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  kind!: AccountingExportDocumentKind;

  @ApiProperty({ type: String, nullable: true })
  number!: string | null;

  @ApiProperty()
  date!: string;

  @ApiProperty({ type: String, nullable: true })
  grossTotal!: string | null;

  @ApiProperty({ description: 'Why the profile cannot book the document.' })
  code!: string;

  @ApiProperty()
  message!: string;
}

export class AccountingExportLeftOutDto {
  @ApiProperty()
  documentCount!: number;

  @ApiProperty({ description: 'Signed gross sum of the left-out documents.' })
  grossTotal!: string;

  @ApiProperty({ type: [AccountingExportLeftOutDocumentDto] })
  documents!: AccountingExportLeftOutDocumentDto[];
}

export class AccountingExportRewrittenNumberDto {
  @ApiProperty({ example: 'M;1' })
  number!: string;

  @ApiProperty({ example: 'M-1' })
  numberInFile!: string;
}

export class AccountingExportPreviewResponseDto {
  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty()
  dateFrom!: string;

  @ApiProperty()
  dateTo!: string;

  @ApiProperty()
  profileVersion!: number;

  @ApiProperty({ example: 'ACP-RZL-AT-EUR-1' })
  profileCode!: string;

  @ApiProperty()
  previewHash!: string;

  @ApiProperty()
  documentCount!: number;

  @ApiProperty({
    type: AccountingExportLeftOutDto,
    description: 'Documents the profile cannot book; not in the file.',
  })
  leftOut!: AccountingExportLeftOutDto;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Incoming IG/§ 13b bills without a stored export tax rate; 19 % is assumed.',
  })
  assumedTaxRateBillNumbers?: string[];

  @ApiPropertyOptional({
    type: [AccountingExportRewrittenNumberDto],
    description:
      'Supplier numbers with characters the file cannot carry, and what the file holds instead.',
  })
  rewrittenNumbers?: AccountingExportRewrittenNumberDto[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Documents booked back on the accounts of today, because their rows were not found in the delivered file.',
  })
  counterBookingsOnCurrentSettings?: string[];

  @ApiProperty()
  rowCount!: number;

  @ApiProperty({ type: [AccountingExportTotalsBucketDto] })
  totals!: AccountingExportTotalsBucketDto[];

  @ApiProperty({ type: [AccountingExportBlockerDto] })
  blockers!: AccountingExportBlockerDto[];

  @ApiProperty({ type: [AccountingExportOverlapSummaryDto] })
  overlaps!: AccountingExportOverlapSummaryDto[];

  @ApiProperty()
  canGenerate!: boolean;
}

export class AccountingExportCreatedResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  filename!: string;

  @ApiProperty({
    example: '2026-01-01',
    description: 'Period start as calculated and exported.',
  })
  dateFrom!: string;

  @ApiProperty({
    example: '2026-01-31',
    description: 'Period end as calculated and exported.',
  })
  dateTo!: string;

  @ApiProperty()
  sha256!: string;

  @ApiProperty()
  documentCount!: number;

  @ApiProperty()
  rowCount!: number;

  @ApiProperty()
  leftOutCount!: number;

  @ApiProperty()
  createdAt!: string;
}

export class AccountingExportListQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  legalEntityId?: string;
}

export class AccountingExportSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty()
  dateFrom!: string;

  @ApiProperty()
  dateTo!: string;

  @ApiProperty()
  filename!: string;

  @ApiProperty()
  sha256!: string;

  @ApiProperty()
  documentCount!: number;

  @ApiProperty()
  rowCount!: number;

  @ApiProperty()
  byteLength!: number;

  @ApiProperty()
  leftOutCount!: number;

  @ApiProperty({ description: 'Signed gross sum of the left-out documents.' })
  leftOutGross!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  createdByUserId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Display name of the creator in this tenant, never the e-mail.',
  })
  createdByName!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'ACP-RZL-AT-EUR-1' })
  profileCode!: string | null;

  @ApiProperty({
    type: AccountingExportChangesDto,
    nullable: true,
    description:
      'Differences since this run; null without access to all its sites.',
  })
  changesSinceRun!: AccountingExportChangesDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Set when the run was taken back.',
  })
  withdrawnAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ACCOUNTING_EXPORT_WITHDRAW_REASONS,
  })
  withdrawnReason!: AccountingExportWithdrawReason | null;

  @ApiProperty({ type: String, nullable: true })
  withdrawnByName!: string | null;
}

export class AccountingExportRunDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  kind!: AccountingExportDocumentKind;

  @ApiProperty({ type: String, nullable: true })
  number!: string | null;

  @ApiProperty()
  date!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Signed gross amount; null for stock adjustments.',
  })
  grossTotal!: string | null;
}

export class AccountingExportDetailDto extends AccountingExportSummaryDto {
  @ApiProperty()
  profileSnapshot!: Record<string, unknown>;

  @ApiProperty()
  documentManifest!: Record<string, unknown>;

  @ApiProperty({ type: [AccountingExportRunDocumentDto] })
  documents!: AccountingExportRunDocumentDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Signed gross sum of the documents in the file.',
  })
  grossTotal!: string | null;

  @ApiProperty({ type: [AccountingExportLeftOutDocumentDto] })
  leftOutDocuments!: AccountingExportLeftOutDocumentDto[];

  @ApiProperty({ type: [String] })
  siteIds!: string[];
}

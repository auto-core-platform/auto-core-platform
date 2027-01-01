import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsCalendarDate } from '../../../common/validation/calendar-date.js';
import {
  ACCOUNTING_PROFILE_GAP_CODES,
  type AccountingProfileGapCode,
} from '../../accounting-profile/accounting-profile-gaps.js';
import {
  ACCOUNTING_EXPORT_BLOCKER_CODES,
  ACCOUNTING_EXPORT_DOCUMENT_KINDS,
} from '../accounting-export-codes.js';
import {
  ACCOUNTING_EXPORT_READINESS_SORT_FIELDS,
  ACCOUNTING_EXPORT_STATUS_FILTERS,
  type AccountingExportStatusFilter,
  ACCOUNTING_EXPORT_READINESS_STATUSES,
  type AccountingExportReadinessStatus,
  type AccountingExportReadinessSortDirection,
  type AccountingExportReadinessSortField,
} from '../accounting-export-readiness.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportDocumentKind,
} from '../accounting-export.types.js';
import {
  AccountingExportBlockedLineDto,
  AccountingExportBlockerDto,
} from './accounting-export.dto.js';

export class AccountingExportReadinessQueryDto {
  @ApiProperty()
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ example: '2026-01-01' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateFrom!: string;

  @ApiProperty({ example: '2026-01-31' })
  @IsCalendarDate('EXPORT_INVALID_RANGE')
  dateTo!: string;

  @ApiPropertyOptional({ enum: ACCOUNTING_EXPORT_READINESS_STATUSES })
  @IsOptional()
  @IsIn([...ACCOUNTING_EXPORT_READINESS_STATUSES])
  status?: AccountingExportReadinessStatus;

  @ApiPropertyOptional({ enum: ACCOUNTING_EXPORT_BLOCKER_CODES })
  @IsOptional()
  @IsIn([...ACCOUNTING_EXPORT_BLOCKER_CODES])
  reason?: AccountingExportBlockerCode;

  @ApiPropertyOptional({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  @IsOptional()
  @IsIn([...ACCOUNTING_EXPORT_DOCUMENT_KINDS])
  documentKind?: AccountingExportDocumentKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ enum: ACCOUNTING_EXPORT_STATUS_FILTERS })
  @IsOptional()
  @IsIn([...ACCOUNTING_EXPORT_STATUS_FILTERS])
  exportStatus?: AccountingExportStatusFilter;

  @ApiPropertyOptional({
    enum: ACCOUNTING_EXPORT_READINESS_SORT_FIELDS,
    default: 'status',
  })
  @IsOptional()
  @IsIn([...ACCOUNTING_EXPORT_READINESS_SORT_FIELDS])
  sortField?: AccountingExportReadinessSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: AccountingExportReadinessSortDirection;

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
}

export class AccountingExportReadinessReasonDto {
  @ApiProperty({ enum: ACCOUNTING_EXPORT_BLOCKER_CODES })
  code!: AccountingExportBlockerCode;

  @ApiProperty({
    description: 'Distinct documents in the period blocked by this reason.',
  })
  documentCount!: number;
}

export class AccountingExportReadinessDocumentKindDto {
  @ApiProperty({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  kind!: AccountingExportDocumentKind;

  @ApiProperty()
  documentCount!: number;

  @ApiProperty()
  exportableCount!: number;

  @ApiProperty()
  blockedCount!: number;
}

export class AccountingExportReadinessSummaryDto {
  @ApiProperty({ description: 'Documents in the period, before any filter.' })
  documentCount!: number;

  @ApiProperty()
  exportableCount!: number;

  @ApiProperty()
  blockedCount!: number;

  @ApiProperty({
    example: '1250.00',
    description: 'Signed gross sum of exportable documents (frozen snapshot).',
  })
  exportableGross!: string;

  @ApiProperty({
    example: '52340.00',
    description: 'Signed gross sum of blocked documents (frozen snapshot).',
  })
  blockedGross!: string;

  @ApiProperty({ type: [AccountingExportReadinessDocumentKindDto] })
  documentKinds!: AccountingExportReadinessDocumentKindDto[];

  @ApiProperty({ type: [AccountingExportReadinessReasonDto] })
  reasons!: AccountingExportReadinessReasonDto[];
}

export class AccountingExportReadinessSiteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}

export class AccountingExportReadinessDocumentBlockerDto {
  @ApiProperty({ enum: ACCOUNTING_EXPORT_BLOCKER_CODES })
  code!: AccountingExportBlockerCode;

  @ApiProperty()
  message!: string;

  @ApiPropertyOptional({
    type: [AccountingExportBlockedLineDto],
    description:
      'Invoice lines without a frozen account; an account can be added.',
  })
  lines?: AccountingExportBlockedLineDto[];
}

export class AccountingExportReadinessDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ACCOUNTING_EXPORT_DOCUMENT_KINDS })
  kind!: AccountingExportDocumentKind;

  @ApiProperty({ type: String, nullable: true })
  number!: string | null;

  @ApiProperty({ example: '2026-01-15' })
  date!: string;

  @ApiProperty({ type: AccountingExportReadinessSiteDto, nullable: true })
  site!: AccountingExportReadinessSiteDto | null;

  @ApiProperty({ type: String, nullable: true })
  partyName!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Supplier of an incoming bill; null for other documents.',
  })
  vendorId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '18900.00',
    description: 'Gross total from the frozen snapshot; credit notes negative.',
  })
  grossTotal!: string | null;

  @ApiProperty({ enum: ['EXPORTABLE', 'BLOCKED'] })
  status!: 'EXPORTABLE' | 'BLOCKED';

  @ApiProperty({ type: [AccountingExportReadinessDocumentBlockerDto] })
  blockers!: AccountingExportReadinessDocumentBlockerDto[];

  @ApiProperty({
    description:
      'In-app path of the document, where its blockers can be reviewed and fixed.',
    example: '/sales/invoices/0b6f0c4e-2f1a-4d8e-9a57-6c1f2a3b4c5d',
  })
  href!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Time of the latest export run that wrote this document; null if none did.',
  })
  exportedAt!: string | null;

  @ApiProperty({
    description: 'The document content differs from what that run wrote.',
  })
  changedSinceExport!: boolean;
}

export class AccountingExportReadinessMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  pageCount!: number;
}

export class AccountingExportReadinessProfileGapDto {
  @ApiProperty({ enum: ACCOUNTING_PROFILE_GAP_CODES })
  code!: AccountingProfileGapCode;

  @ApiPropertyOptional({
    description: 'Profile field key for missingField, e.g. chart.',
  })
  field?: string;

  @ApiPropertyOptional({
    description:
      'Source categories without revenue account (missingSourceMappings).',
  })
  count?: number;
}

export class AccountingExportReadinessProfileDto {
  @ApiProperty({
    description: 'Whether the legal entity has an accounting export profile.',
  })
  configured!: boolean;

  @ApiProperty({
    description:
      'Whether export preview and generation accept the profile (configured, enabled and supported).',
  })
  canGenerate!: boolean;

  @ApiProperty({
    type: [AccountingExportReadinessProfileGapDto],
    description:
      'Every reason the profile cannot produce an export; the same gaps the settings panel shows.',
  })
  gaps!: AccountingExportReadinessProfileGapDto[];

  @ApiProperty({
    description:
      'German legal entity whose export writes no date of supply or tax period (AUT-4535). A hint; it blocks nothing.',
  })
  supplyPeriodOff!: boolean;
}

export class AccountingExportReadinessResponseDto {
  @ApiProperty()
  legalEntityId!: string;

  @ApiProperty({ example: '2026-01-01' })
  dateFrom!: string;

  @ApiProperty({ example: '2026-01-31' })
  dateTo!: string;

  @ApiProperty({
    description:
      'Whether the lock date covers the period end. Exports require a closed period.',
  })
  periodClosed!: boolean;

  @ApiProperty({ type: String, nullable: true })
  lockDate!: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Last day of the month in closing (AUT-4901), or null when no month after the lock date is in closing.',
  })
  closingDate!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When the lock or closing date was last moved; null for changes before AUT-4901.',
  })
  periodChangedAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Who last moved the lock or closing date.',
  })
  periodChangedByName!: string | null;

  @ApiProperty({
    minimum: 1,
    maximum: 12,
    description:
      'First month (1-12) of the legal entity fiscal year; drives period quick picks.',
  })
  fiscalYearStartMonth!: number;

  @ApiProperty({ type: AccountingExportReadinessProfileDto })
  exportProfile!: AccountingExportReadinessProfileDto;

  @ApiProperty({ type: AccountingExportReadinessSummaryDto })
  summary!: AccountingExportReadinessSummaryDto;

  @ApiProperty({
    type: [AccountingExportBlockerDto],
    description:
      'Blockers that apply to every export in the period but do not belong to a listed document, such as documents without a legal entity or site.',
  })
  tenantWideBlockers!: AccountingExportBlockerDto[];

  @ApiProperty({ type: [AccountingExportReadinessDocumentDto] })
  data!: AccountingExportReadinessDocumentDto[];

  @ApiProperty({ type: AccountingExportReadinessMetaDto })
  meta!: AccountingExportReadinessMetaDto;
}

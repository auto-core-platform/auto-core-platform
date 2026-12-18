import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  IsNotEmpty,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  CustomerConsentChannel,
  CustomerConsentPurpose,
  CustomerType,
  PrivacyTemplateVersionStatus,
} from '@prisma/client';
import {
  MANIFEST_KINDS,
  MAX_FIELD_NAME_LENGTH,
  MAX_MANIFEST_ENTRIES,
  MAX_TEXT_SNAPSHOT_LENGTH,
  type ManifestKind,
} from './privacy-declaration-manifest.js';

const PDF_FIELD_TYPES = [
  'CHECKBOX',
  'RADIO',
  'BUTTON',
  'TEXT',
  'CHOICE',
  'SIGNATURE',
  'OTHER',
] as const;
const ISSUE_RULES = [
  'PDF_FIELD_MISSING',
  'PDF_FIELD_WRONG_TYPE',
  'CHECKBOX_PRESELECTED',
  'CONTROL_FIELD_MISSING',
  'CONTROL_FIELD_NOT_HIDDEN',
  'CONSENT_TEXT_EMPTY',
] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Multipart fields arrive as strings. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class PrivacyManifestEntryDto {
  @ApiProperty({ maxLength: MAX_FIELD_NAME_LENGTH, example: 'consent_email' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_FIELD_NAME_LENGTH)
  pdfField!: string;

  @ApiProperty({ enum: MANIFEST_KINDS })
  @IsIn(MANIFEST_KINDS)
  kind!: ManifestKind;

  @ApiPropertyOptional({
    enum: CustomerConsentPurpose,
    description: 'Only for CONSENT.',
  })
  @IsOptional()
  @IsEnum(CustomerConsentPurpose)
  purpose?: CustomerConsentPurpose;

  @ApiPropertyOptional({
    enum: CustomerConsentChannel,
    description: 'Only for CONSENT.',
  })
  @IsOptional()
  @IsEnum(CustomerConsentChannel)
  channel?: CustomerConsentChannel;

  @ApiProperty()
  @IsBoolean()
  required!: boolean;

  @ApiProperty({
    maxLength: MAX_TEXT_SNAPSHOT_LENGTH,
    description: 'Exact text next to the field, kept as evidence.',
  })
  @IsString()
  @MaxLength(MAX_TEXT_SNAPSHOT_LENGTH)
  textSnapshot!: string;
}

export class UploadPrivacyTemplateVersionDto {
  @ApiProperty({ format: 'uuid', description: 'Controller legal entity.' })
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ enum: CustomerType })
  @IsEnum(CustomerType)
  customerType!: CustomerType;

  @ApiProperty({ maxLength: 40, example: '2026-12' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  noticeTextVersion!: string;

  @ApiProperty({ maxLength: 40, example: '2026-12' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  consentTextVersion!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  requiresResign?: boolean;
}

export class UpdatePrivacyTemplateVersionDto {
  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  noticeTextVersion?: string;

  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  consentTextVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresResign?: boolean;

  @ApiPropertyOptional({
    type: () => [PrivacyManifestEntryDto],
    maxItems: MAX_MANIFEST_ENTRIES,
    description: 'Replaces the whole manifest.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MANIFEST_ENTRIES)
  @ValidateNested({ each: true })
  @Type(() => PrivacyManifestEntryDto)
  fieldManifest?: PrivacyManifestEntryDto[];
}

export class PrivacyPdfFieldDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: PDF_FIELD_TYPES })
  type!: (typeof PDF_FIELD_TYPES)[number];

  @ApiProperty()
  checked!: boolean;

  @ApiProperty()
  hidden!: boolean;
}

export class PrivacyCheckIssueDto {
  @ApiProperty({ enum: ISSUE_RULES })
  rule!: (typeof ISSUE_RULES)[number];

  @ApiProperty({ description: 'PDF field the issue is about.' })
  field!: string;

  @ApiProperty({ description: 'English reason.' })
  message!: string;
}

export class PrivacyCheckResultDto {
  @ApiProperty()
  ok!: boolean;

  @ApiProperty({ format: 'date-time' })
  checkedAt!: string;

  @ApiProperty({ type: [PrivacyCheckIssueDto] })
  issues!: PrivacyCheckIssueDto[];

  @ApiProperty({
    type: [PrivacyPdfFieldDto],
    description: 'Form fields found in the PDF.',
  })
  fields!: PrivacyPdfFieldDto[];
}

export class PrivacyTemplateVersionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  templateId!: string;

  @ApiProperty()
  versionNumber!: number;

  @ApiProperty({ enum: PrivacyTemplateVersionStatus })
  status!: PrivacyTemplateVersionStatus;

  @ApiProperty()
  requiresResign!: boolean;

  @ApiProperty()
  noticeTextVersion!: string;

  @ApiProperty()
  consentTextVersion!: string;

  @ApiProperty()
  pdfFileName!: string;

  @ApiProperty()
  pdfSizeBytes!: number;

  @ApiProperty({ description: 'SHA-256 of the stored PDF, lower-case hex.' })
  pdfSha256!: string;

  @ApiProperty({ type: [PrivacyManifestEntryDto] })
  fieldManifest!: PrivacyManifestEntryDto[];

  @ApiProperty({ type: () => PrivacyCheckResultDto, nullable: true })
  check!: PrivacyCheckResultDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  retiredAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class PrivacyTemplateDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  legalEntityId!: string;

  @ApiProperty()
  legalEntityName!: string;

  @ApiProperty({ enum: CustomerType })
  customerType!: CustomerType;

  @ApiProperty({
    type: [PrivacyTemplateVersionDto],
    description: 'Newest version first.',
  })
  versions!: PrivacyTemplateVersionDto[];
}

export class PrivacyTemplateListResponseDto {
  @ApiProperty({ type: [PrivacyTemplateDto] })
  data!: PrivacyTemplateDto[];
}

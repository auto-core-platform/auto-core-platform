import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  CustomerConsentChannel,
  CustomerConsentPurpose,
  CustomerPrivacyNoticeSource,
  CustomerType,
  SignatureRequestChannel,
  SignatureRequestStatus,
} from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

/** Body of `POST /customers/:id/privacy-declarations/signature-requests` (ADR-0049 §8.1). */
export class CreatePrivacyDeclarationSignatureRequestDto {
  @ApiProperty({ format: 'uuid', description: 'The controller legal entity.' })
  @IsUUID()
  controllerLegalEntityId!: string;

  @ApiProperty({ enum: SignatureRequestChannel })
  @IsEnum(SignatureRequestChannel)
  channel!: SignatureRequestChannel;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Tablet to push to; defaults to the site tablet.',
  })
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({
    description: 'Link email recipient; defaults to the customer email.',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  recipientEmail?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Context only, never a requirement.',
  })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;
}

/** Multipart body of `POST /customers/:id/privacy-declarations/paper` (AUT-2833), with the scan in `file`. */
export class RecordPaperDeclarationDto {
  @ApiProperty({ format: 'uuid', description: 'The controller legal entity.' })
  @IsUUID()
  controllerLegalEntityId!: string;

  @ApiProperty({ format: 'uuid', description: 'The version that was signed.' })
  @IsUUID()
  templateVersionId!: string;

  @ApiProperty({ format: 'date', description: 'The day of the signature.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @MaxLength(10)
  signedOn!: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'The ticked consent boxes, each `PURPOSE:CHANNEL`.',
  })
  // A multipart field sent once arrives as a string, sent several times as a list.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? [value] : value,
  )
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  granted?: string[];
}

/** A signature request as the customer page needs it: ids, status and times. No URL, no signee, no values. */
export class PrivacyDeclarationRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: SignatureRequestStatus })
  status!: SignatureRequestStatus;

  @ApiProperty({ enum: SignatureRequestChannel })
  channel!: SignatureRequestChannel;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  templateVersionId!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  signedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  cancelReason!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Why a request failed (error type such as CLIENT_UNKNOWN), never a provider code or message.',
  })
  errorType!: string | null;

  @ApiProperty({ description: 'An integrity alert is open on this request.' })
  integrityAlert!: boolean;
}

export class PrivacyDeclarationFieldOutcomeDto {
  @ApiProperty({ enum: CustomerConsentPurpose })
  purpose!: CustomerConsentPurpose;

  @ApiProperty({ enum: CustomerConsentChannel })
  channel!: CustomerConsentChannel;

  @ApiProperty({
    description:
      'GRANTED, REVOKED, DECLINED_NO_GRANT, NOT_APPLIED_NEWER_CHOICE, NOT_APPLIED_NO_CONTACT or ALREADY_APPLIED.',
  })
  outcome!: string;
}

export class PrivacyNoticeReceiptDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  templateVersionId!: string;

  @ApiProperty()
  versionNumber!: number;

  @ApiProperty()
  noticeTextVersion!: string;

  @ApiProperty()
  language!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  suppliedAt!: string;

  @ApiProperty({ enum: CustomerPrivacyNoticeSource })
  source!: CustomerPrivacyNoticeSource;

  @ApiProperty({
    enum: SignatureRequestChannel,
    nullable: true,
    description: 'Null for a signature on paper.',
  })
  deliveryChannel!: SignatureRequestChannel | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  signatureRequestId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Who recorded a signature on paper.',
  })
  recordedByName!: string | null;

  @ApiProperty({ type: [PrivacyDeclarationFieldOutcomeDto] })
  fields!: PrivacyDeclarationFieldOutcomeDto[];
}

export class PrivacyDeclarationCurrentVersionDto {
  @ApiProperty({ format: 'uuid' })
  templateVersionId!: string;

  @ApiProperty()
  versionNumber!: number;

  @ApiProperty()
  noticeTextVersion!: string;
}

export class PrivacyPaperConsentDto {
  @ApiProperty({ enum: CustomerConsentPurpose })
  purpose!: CustomerConsentPurpose;

  @ApiProperty({ enum: CustomerConsentChannel })
  channel!: CustomerConsentChannel;

  @ApiProperty({ description: 'The wording of the box in this version.' })
  text!: string;
}

/** A version a signed paper can belong to, with its consent boxes. */
export class PrivacyPaperVersionDto {
  @ApiProperty({ format: 'uuid' })
  templateVersionId!: string;

  @ApiProperty()
  noticeTextVersion!: string;

  @ApiProperty({ type: [PrivacyPaperConsentDto] })
  consents!: PrivacyPaperConsentDto[];
}

export class PrivacyDeclarationControllerStateDto {
  @ApiProperty({ format: 'uuid' })
  controllerLegalEntityId!: string;

  @ApiProperty()
  controllerName!: string;

  @ApiProperty({ enum: CustomerType })
  customerType!: CustomerType;

  @ApiProperty({
    type: PrivacyDeclarationCurrentVersionDto,
    nullable: true,
    description: 'The published version for the customer type, if any.',
  })
  currentVersion!: PrivacyDeclarationCurrentVersionDto | null;

  @ApiProperty({
    type: [PrivacyPaperVersionDto],
    description: 'Published and retired versions, newest first.',
  })
  paperVersions!: PrivacyPaperVersionDto[];

  @ApiProperty({
    description:
      'Computed: the latest receipt is older than a published version that requires a new signature.',
  })
  newVersionOpen!: boolean;

  @ApiProperty({ type: [PrivacyNoticeReceiptDto] })
  receipts!: PrivacyNoticeReceiptDto[];

  @ApiProperty({ type: [PrivacyDeclarationRequestDto] })
  requests!: PrivacyDeclarationRequestDto[];
}

export class PrivacyDeclarationsResponseDto {
  @ApiProperty({ type: [PrivacyDeclarationControllerStateDto] })
  controllers!: PrivacyDeclarationControllerStateDto[];
}

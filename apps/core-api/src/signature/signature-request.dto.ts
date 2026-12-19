import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  SignatureRequestChannel,
  SignatureRequestKind,
  SignatureRequestStatus,
} from '@prisma/client';

/** Result of "Status aktualisieren". Status and times only: no signee, no URL, no document data. */
export class SignatureRefreshResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: SignatureRequestStatus })
  status!: SignatureRequestStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastObservedAt!: string | null;

  @ApiProperty({
    description:
      'False when the request was already final, so autosign was not asked.',
  })
  refreshed!: boolean;
}

/** One signature request as the order and customer pages show it. No signing URL, no storage keys, no hashes. */
export class SignatureRequestResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: SignatureRequestKind })
  kind!: SignatureRequestKind;

  @ApiProperty({ enum: SignatureRequestChannel })
  channel!: SignatureRequestChannel;

  @ApiProperty({ enum: SignatureRequestStatus })
  status!: SignatureRequestStatus;

  @ApiProperty({ type: String, nullable: true })
  cancelReason!: string | null;

  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signeeName!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  signedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiredAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Set when the customer signed but ACP did not apply it (late, or decided through another channel).',
  })
  lateSignatureAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Set when the signed document no longer matches the one ACP sent.',
  })
  integrityAlertAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastObservedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastErrorType!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastErrorCode!: string | null;

  @ApiProperty()
  remindCount!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastRemindedAt!: string | null;

  @ApiProperty({ description: 'The signed PDF is stored and can be opened.' })
  hasSignedDocument!: boolean;
}

/** A short-lived read link to the stored signed PDF (at most 15 minutes). */
export class SignedDocumentLinkResponseDto {
  @ApiProperty()
  url!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;

  @ApiProperty()
  filename!: string;
}

/** "Neu senden": the channel and recipient of the new request; everything left out is taken from the old one. */
export class ReplaceSignatureRequestDto {
  @ApiPropertyOptional({ enum: SignatureRequestChannel })
  @IsOptional()
  @IsEnum(SignatureRequestChannel)
  channel?: SignatureRequestChannel;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Tablet or tablet group.',
  })
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({ description: 'Customer email for `LINK_EMAIL`.' })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  recipientEmail?: string;
}

/** The evidence of a request as "Nachweis" shows it: times, device, place and hashes. No signing URL, no storage keys. */
export class SignatureEvidenceResponseDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  signedAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Device time as the tablet reported it. Display only.',
  })
  signingClientTime!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signeeName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signeeEmail!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signingLocation!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signingClientName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  signingClientTimeZone!: string | null;

  @ApiProperty({ description: 'SHA-256 of the document ACP sent.' })
  documentSha256!: string;

  @ApiProperty({ type: String, nullable: true })
  signedPdfSha256!: string | null;

  @ApiProperty({ type: String, nullable: true })
  evidenceSha256!: string | null;
}

/** One request with its evidence (staff view; read permission of the subject). */
export class SignatureRequestDetailResponseDto extends SignatureRequestResponseDto {
  @ApiProperty({ type: SignatureEvidenceResponseDto })
  evidence!: SignatureEvidenceResponseDto;
}

/** The signing link of an open request, for the advisor to hand over. Shown once; never stored or logged by ACP's UI. */
export class SignatureSigningLinkResponseDto {
  @ApiProperty()
  url!: string;
}

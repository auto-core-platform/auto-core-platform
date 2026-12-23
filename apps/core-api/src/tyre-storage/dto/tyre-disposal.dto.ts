import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  TyreDisposalConsentType,
  TyreDisposalState,
  TyreSetDocumentKind,
} from '@prisma/client';
import {
  IsEnum,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

/** At least one non-blank character. */
const NOT_BLANK = /\S/;
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const isWritten = (dto: DisposeTyreSetDto) =>
  dto.consentType === TyreDisposalConsentType.WRITTEN;
const isVerbal = (dto: DisposeTyreSetDto) =>
  dto.consentType === TyreDisposalConsentType.VERBAL;

export class DisposeTyreSetDto {
  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({
    enum: TyreDisposalConsentType,
    enumName: 'TyreDisposalConsentType',
  })
  @IsEnum(TyreDisposalConsentType)
  consentType!: TyreDisposalConsentType;

  @ApiProperty({ type: String, format: 'date' })
  @IsCalendarDate('DATE_INVALID')
  consentDate!: string;

  @ApiPropertyOptional({
    description: 'WRITTEN: id of the CONSENT document filed on this set.',
  })
  @ValidateIf(isWritten)
  @IsUUID()
  documentId?: string;

  @ApiPropertyOptional({
    maxLength: 120,
    description: 'VERBAL: who agreed.',
  })
  @ValidateIf(isVerbal)
  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(120)
  personName?: string;

  @ApiPropertyOptional({ example: '14:30', description: 'VERBAL: clock time.' })
  @ValidateIf(isVerbal)
  @Matches(CLOCK_TIME)
  consentTime?: string;

  @ApiPropertyOptional({
    maxLength: 120,
    description: 'VERBAL: the employee who took the consent.',
  })
  @ValidateIf(isVerbal)
  @IsString()
  @Matches(NOT_BLANK)
  @MaxLength(120)
  staffName?: string;
}

export class UploadTyreSetDocumentBodyDto {
  @ApiProperty({ type: 'string', format: 'binary' })
  file!: unknown;

  @ApiProperty({
    enum: TyreSetDocumentKind,
    enumName: 'TyreSetDocumentKind',
  })
  kind!: TyreSetDocumentKind;
}

export class TyreSetDocumentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: TyreSetDocumentKind,
    enumName: 'TyreSetDocumentKind',
  })
  kind!: TyreSetDocumentKind;

  @ApiProperty()
  filename!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Short-lived signed read URL.',
  })
  url!: string | null;
}

export class TyreDisposalRecordDto {
  @ApiProperty({ enum: TyreDisposalState, enumName: 'TyreDisposalState' })
  state!: TyreDisposalState;

  @ApiProperty()
  reason!: string;

  @ApiProperty({
    enum: TyreDisposalConsentType,
    enumName: 'TyreDisposalConsentType',
  })
  consentType!: TyreDisposalConsentType;

  @ApiProperty({ format: 'date' })
  consentDate!: string;

  @ApiProperty({ type: String, nullable: true })
  consentTime!: string | null;

  @ApiProperty({ type: String, nullable: true })
  personName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  staffName!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  earliestDisposalOn!: string | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'VERBAL: whether the confirmation e-mail was accepted by the mail provider.',
  })
  confirmationSent!: boolean | null;
}

export class TyreDisposalResponseDto {
  @ApiProperty({ type: TyreDisposalRecordDto, nullable: true })
  record!: TyreDisposalRecordDto | null;

  @ApiProperty({
    description: 'A marked set may be disposed of now (waiting period over).',
  })
  canComplete!: boolean;

  @ApiProperty({ description: 'This user may take the disposal back.' })
  canRevert!: boolean;

  @ApiProperty({
    description:
      'True for the management ("Wieder aufnehmen"), false for the plain undo.',
  })
  revertAsManager!: boolean;

  @ApiProperty({ type: [TyreSetDocumentResponseDto] })
  documents!: TyreSetDocumentResponseDto[];
}

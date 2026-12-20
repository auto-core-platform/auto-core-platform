import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import {
  SignatureRequestChannel,
  SignatureRequestKind,
  SignatureRequestStatus,
} from '@prisma/client';

export const AUTOSIGN_CONNECTION_KINDS = Object.values(SignatureRequestKind);
export const AUTOSIGN_TEST_STATUSES = [
  'CONNECTED',
  'CREDENTIALS_INVALID',
  'UNREACHABLE',
] as const;
export type AutosignTestStatus = (typeof AUTOSIGN_TEST_STATUSES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class AutosignSettingsFieldsDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Site restriction; empty means all sites.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  siteIds?: string[];

  @ApiPropertyOptional({ enum: AUTOSIGN_CONNECTION_KINDS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(SignatureRequestKind, { each: true })
  enabledKinds?: SignatureRequestKind[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string', format: 'uuid' },
    description: 'Site id to default tablet or group id.',
  })
  @IsOptional()
  @IsObject()
  defaultClientIdBySite?: Record<string, string>;
}

export class CreateAutosignConnectionDto extends AutosignSettingsFieldsDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Legal entity the installation belongs to.',
  })
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({
    maxLength: 2048,
    example: 'https://signing.dealer.example',
    description:
      'HTTPS URL on port 443. Private, local and plain-HTTP targets are refused with `AUTOSIGN_BASE_URL_NOT_ALLOWED`.',
  })
  @Transform(trim)
  @IsString()
  @MaxLength(2048)
  @Length(1, 2048)
  baseUrl!: string;

  @ApiProperty({
    maxLength: 200,
    description: 'API user of this installation (one per ACP connection).',
  })
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  @Length(1, 200)
  apiUserId!: string;

  @ApiProperty({
    minLength: 1,
    maxLength: 512,
    writeOnly: true,
    description: 'Write-only. Never returned.',
  })
  @IsString()
  @MaxLength(512)
  @Length(1, 512)
  apiKey!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Existing connection of the same legal entity that this one replaces. It is retired in the same step.',
  })
  @IsOptional()
  @IsUUID()
  replacesConnectionId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  @Length(1, 200)
  initiatorName?: string;

  @ApiPropertyOptional({ maxLength: 400 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(400)
  @Length(1, 400)
  initiatorAddress?: string;
}

export class UpdateAutosignConnectionDto extends AutosignSettingsFieldsDto {
  @ApiPropertyOptional({
    minLength: 1,
    maxLength: 512,
    writeOnly: true,
    description: 'Replaces the stored key. Write-only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  @Length(1, 512)
  apiKey?: string;

  @ApiPropertyOptional({
    type: String,
    maxLength: 200,
    nullable: true,
    description: 'Empty or null falls back to the legal entity name.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  @Length(0, 200)
  initiatorName?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 400, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(400)
  @Length(0, 400)
  initiatorAddress?: string | null;

  @ApiPropertyOptional({
    description:
      'Enabling needs the AVV confirmation (`AUTOSIGN_AVV_REQUIRED`).',
  })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    enum: [true],
    description: '"AVV liegt vor": stored with user and time.',
  })
  @IsOptional()
  @Equals(true)
  confirmAvv?: true;

  @ApiPropertyOptional({
    enum: [true],
    description: 'Retires the connection (no new dispatches). Not reversible.',
  })
  @IsOptional()
  @Equals(true)
  retire?: true;
}

export class AutosignConnectionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  legalEntityId!: string;

  @ApiProperty()
  legalEntityName!: string;

  @ApiProperty({ type: [String] })
  siteIds!: string[];

  @ApiProperty()
  baseUrl!: string;

  @ApiProperty()
  apiUserId!: string;

  @ApiProperty({
    description:
      'The key itself is never returned; this only says that one is stored.',
  })
  apiKeyStored!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  apiKeyChangedAt!: string | null;

  @ApiProperty()
  enabled!: boolean;

  @ApiProperty({ enum: AUTOSIGN_CONNECTION_KINDS, isArray: true })
  enabledKinds!: SignatureRequestKind[];

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  defaultClientIdBySite!: Record<string, string>;

  @ApiProperty({ type: String, nullable: true })
  initiatorName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  initiatorAddress!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  avvConfirmedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  avvConfirmedByEmail!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastSyncAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastSyncOutcome!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pausedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  pausedReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  retiredAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

export class AutosignConnectionListResponseDto {
  @ApiProperty({ type: [AutosignConnectionResponseDto] })
  data!: AutosignConnectionResponseDto[];
}

export class AutosignClientDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    description: 'false: the tablet is registered but currently not active.',
  })
  active!: boolean;

  @ApiProperty({ enum: ['CLIENT', 'GROUP'] })
  type!: 'CLIENT' | 'GROUP';
}

export class AutosignClientListResponseDto {
  @ApiProperty({ type: [AutosignClientDto] })
  data!: AutosignClientDto[];
}

export class AutosignConnectionTestResponseDto {
  @ApiProperty({ enum: AUTOSIGN_TEST_STATUSES })
  status!: AutosignTestStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  checkedAt!: string;

  @ApiProperty({
    type: [AutosignClientDto],
    description: 'Tablets and groups; empty unless `status` is CONNECTED.',
  })
  clients!: AutosignClientDto[];
}

/** One dead-letter entry (ADR-0049 §5.5): ids, kinds and error codes only, no customer or document data. */
export class AutosignFailedRequestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: SignatureRequestKind })
  kind!: SignatureRequestKind;

  @ApiProperty({ enum: SignatureRequestChannel })
  channel!: SignatureRequestChannel;

  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  failedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  errorType!: string | null;

  @ApiProperty({ type: String, nullable: true })
  errorCode!: string | null;

  @ApiProperty()
  attempts!: number;
}

export class AutosignFailedRequestListResponseDto {
  @ApiProperty({ type: [AutosignFailedRequestDto] })
  data!: AutosignFailedRequestDto[];
}

export class AutosignRetryResponseDto {
  @ApiProperty({ format: 'uuid', description: 'The new request.' })
  id!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The failed request it replaces.',
  })
  replacesId!: string;

  @ApiProperty({ enum: SignatureRequestStatus })
  status!: SignatureRequestStatus;
}

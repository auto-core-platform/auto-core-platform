import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsISO8601,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  PUBLIC_API_SCOPES,
  type PublicApiScope,
} from '../../public-api-scopes.js';

export const TENANT_API_KEY_STATUSES = [
  'ACTIVE',
  'REVOKED',
  'EXPIRED',
] as const;
export type TenantApiKeyStatus = (typeof TENANT_API_KEY_STATUSES)[number];

export class CreateTenantApiKeyDto {
  @ApiProperty({ maxLength: 120, description: 'Label shown in the key list.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiProperty({
    isArray: true,
    enum: PUBLIC_API_SCOPES,
    minItems: 1,
    description:
      'Scopes granted to the key. A write scope needs the public_api_write flag and a creator who holds its permissions at every active site.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn([...PUBLIC_API_SCOPES], { each: true })
  scopes!: PublicApiScope[];

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Optional expiry (date or timestamp). In the future, within the maximum lifetime; defaults to the maximum.',
  })
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt?: string;
}

export const API_KEY_RENEW_MAX_GRACE_DAYS = 90;

export class RenewTenantApiKeyDto {
  @ApiProperty({
    minimum: 1,
    maximum: API_KEY_RENEW_MAX_GRACE_DAYS,
    description:
      'Days the old key keeps working next to the new one. It never lives longer than its own expiry.',
  })
  @IsInt()
  @Min(1)
  @Max(API_KEY_RENEW_MAX_GRACE_DAYS)
  gracePeriodDays!: number;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Optional expiry of the new key. Must be in the future.',
  })
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt?: string;
}

export class TenantApiKeyResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    example: 'acp_live_3f9a2c1b',
    description:
      'Display prefix only. The secret is never returned again after creation.',
  })
  keyPrefix!: string;

  @ApiProperty({ isArray: true, enum: PUBLIC_API_SCOPES })
  scopes!: string[];

  @ApiProperty({ enum: TENANT_API_KEY_STATUSES })
  status!: TenantApiKeyStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiPropertyOptional({ type: String, format: 'email', nullable: true })
  createdByEmail?: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  createdByUserId?: string | null;

  @ApiProperty({
    description:
      'True when the creator is deactivated in this tenant. The key keeps working (ADR-0026).',
  })
  createdByDeactivated!: boolean;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  lastUsedAt?: Date | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  expiresAt?: Date | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  revokedAt?: Date | null;

  @ApiPropertyOptional({
    type: String,
    format: 'email',
    nullable: true,
    description:
      'Who revoked the key. Null while the key is not revoked or when the user no longer exists.',
  })
  revokedByEmail?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Set when the key was renewed: the id of its successor.',
  })
  replacedByKeyId?: string | null;
}

export class TenantApiKeyCreatedResponseDto extends TenantApiKeyResponseDto {
  @ApiProperty({
    example:
      'acp_live_3f9a2c1b-7d4e-4f2a-9b8c-1234567890ab_<64 hex characters>',
    description:
      'Full API key. Returned exactly once, at creation. Store it now; it cannot be retrieved again.',
  })
  token!: string;
}

export class TenantApiKeyListResponseDto {
  @ApiProperty({ type: [TenantApiKeyResponseDto] })
  data!: TenantApiKeyResponseDto[];
}

export class ListTenantApiKeyRequestsQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 10 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class TenantApiKeyRequestEntryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, nullable: true, example: 'GET' })
  method!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '/api/public/v1/customers',
    description: 'Route template, never the raw URL or query string.',
  })
  route!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'customers:read' })
  scope!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  httpStatus!: number | null;

  @ApiProperty({ enum: ['EXECUTED', 'REFUSED', 'FAILED'] })
  outcome!: string;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
}

export class TenantApiKeyRequestPageResponseDto {
  @ApiProperty({ type: [TenantApiKeyRequestEntryResponseDto] })
  data!: TenantApiKeyRequestEntryResponseDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

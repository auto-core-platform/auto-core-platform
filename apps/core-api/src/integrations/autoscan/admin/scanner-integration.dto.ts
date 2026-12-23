import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { SCANNER_MODULES } from '../../../permissions/operation-table.scanner.js';

export const SCANNER_INTEGRATION_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type ScannerIntegrationStatus =
  (typeof SCANNER_INTEGRATION_STATUSES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateScannerIntegrationDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;
}

export class UpdateScannerIntegrationDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({
    isArray: true,
    enum: SCANNER_MODULES,
    description: 'Enabled modules. Modules not listed are off.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn([...SCANNER_MODULES], { each: true })
  enabledModules?: (typeof SCANNER_MODULES)[number][];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  anonymousReads?: boolean;
}

export class CreateScannerInstallationDto {
  @ApiProperty({ description: 'autoscan InstallationId (guid).' })
  @IsUUID()
  installationId!: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name?: string;
}

export class CreateScannerStorageMappingDto {
  @ApiProperty({ maxLength: 120, description: 'autoscan storage code.' })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  storageCode!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  siteId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Warehouse root of the site.',
  })
  @IsOptional()
  @IsUUID()
  warehouseLocationId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Receiving bin (a bin of the site).',
  })
  @IsOptional()
  @IsUUID()
  receivingBinId?: string;
}

export class CreateScannerUserLinkDto {
  @ApiProperty({ maxLength: 120, description: 'autoscan UserId.' })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  scannerUserId!: string;

  @ApiProperty({ format: 'uuid', description: 'Staff user the scan runs as.' })
  @IsUUID()
  userId!: string;
}

export class SetScannerEntryBlockedDto {
  @ApiProperty({ description: 'True refuses further scans of this entry.' })
  @IsBoolean()
  blocked!: boolean;
}

export class ListScannerRequestsQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ScannerStorageMappingResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  storageCode!: string;
  @ApiProperty({ format: 'uuid' })
  siteId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  warehouseLocationId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  receivingBinId!: string | null;
}

export class ScannerInstallationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ description: 'autoscan InstallationId.' })
  installationId!: string;
  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
  @ApiProperty({ description: 'Blocked: its scans are refused.' })
  blocked!: boolean;
  @ApiProperty({ description: 'Used in a scan: it can only be blocked.' })
  used!: boolean;
  @ApiProperty({ type: [ScannerStorageMappingResponseDto] })
  mappings!: ScannerStorageMappingResponseDto[];
}

export class ScannerUserLinkResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  scannerUserId!: string;
  @ApiProperty({ format: 'uuid' })
  userId!: string;
  @ApiProperty({ type: String, nullable: true })
  userEmail!: string | null;
  @ApiProperty({ description: 'Blocked: its scans are refused.' })
  blocked!: boolean;
  @ApiProperty({ description: 'Used in a scan: it can only be blocked.' })
  used!: boolean;
}

export class ScannerIntegrationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({ description: 'HTTP Basic username. Not a secret.' })
  basicUsername!: string;
  @ApiProperty({ enum: SCANNER_INTEGRATION_STATUSES })
  status!: ScannerIntegrationStatus;
  @ApiProperty({ isArray: true, enum: SCANNER_MODULES })
  enabledModules!: string[];
  @ApiProperty()
  anonymousReads!: boolean;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  rotatedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: Date | null;
  @ApiProperty({ type: [ScannerInstallationResponseDto] })
  installations!: ScannerInstallationResponseDto[];
  @ApiProperty({ type: [ScannerUserLinkResponseDto] })
  userLinks!: ScannerUserLinkResponseDto[];
}

export class ScannerIntegrationListResponseDto {
  @ApiProperty({ type: [ScannerIntegrationResponseDto] })
  data!: ScannerIntegrationResponseDto[];
}

export class ScannerIntegrationSecretsDto {
  @ApiProperty({ description: 'Basic username.' })
  basicUsername!: string;
  @ApiProperty({
    description: 'Basic password. Returned once; it cannot be retrieved again.',
  })
  accessKey!: string;
  @ApiProperty({
    description:
      'AuthenticationToken for the SOAP body. Returned once; it cannot be retrieved again.',
  })
  authenticationToken!: string;
}

/** Returned by create and rotate only. */
export class ScannerIntegrationWithSecretsResponseDto extends ScannerIntegrationResponseDto {
  @ApiProperty({ type: ScannerIntegrationSecretsDto })
  secrets!: ScannerIntegrationSecretsDto;
}

export class ScannerRequestLogEntryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ format: 'uuid' })
  integrationId!: string;
  @ApiProperty()
  operation!: string;
  @ApiProperty({ enum: ['EXECUTED', 'REFUSED', 'FAILED'] })
  outcome!: string;
  @ApiProperty()
  statusCode!: number;
  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
  @ApiProperty()
  latencyMs!: number;
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class ScannerRequestLogPageResponseDto {
  @ApiProperty({ type: [ScannerRequestLogEntryResponseDto] })
  data!: ScannerRequestLogEntryResponseDto[];
  @ApiProperty()
  total!: number;
  @ApiProperty()
  page!: number;
  @ApiProperty()
  pageSize!: number;
}

export class ScannerOptionsSiteDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  name!: string;
}

export class ScannerOptionsLocationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ format: 'uuid' })
  siteId!: string;
  @ApiProperty()
  code!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({ enum: ['warehouse', 'bin'] })
  type!: 'warehouse' | 'bin';
}

export class ScannerOptionsUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  email!: string;
}

/** Picker data for the mapping and user-link forms. */
export class ScannerOptionsResponseDto {
  @ApiProperty({ type: [ScannerOptionsSiteDto] })
  sites!: ScannerOptionsSiteDto[];
  @ApiProperty({ type: [ScannerOptionsLocationDto] })
  locations!: ScannerOptionsLocationDto[];
  @ApiProperty({ type: [ScannerOptionsUserDto] })
  users!: ScannerOptionsUserDto[];
}

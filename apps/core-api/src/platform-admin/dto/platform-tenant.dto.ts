import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TenantMemberRole } from '@prisma/client';
import { PLATFORM_ONBOARDING_STEP_IDS } from '../platform-tenant-onboarding.js';

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function parseOptionalNumber(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return Number(value);
}

function parseOptionalBoolean(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

export const PLATFORM_TENANT_SORT_FIELDS = [
  'name',
  'slug',
  'memberCount',
  'isActive',
  'createdAt',
] as const;
export type PlatformTenantSortField =
  (typeof PLATFORM_TENANT_SORT_FIELDS)[number];

export class ListPlatformTenantsQueryDto {
  @ApiPropertyOptional({ description: 'Search by tenant name or slug' })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  search?: string;

  @ApiPropertyOptional({ description: 'Include inactive tenants when true' })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  includeInactive?: boolean;

  @ApiPropertyOptional({
    description:
      'Only inactive tenants when true (takes precedence over includeInactive)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  onlyInactive?: boolean;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: PLATFORM_TENANT_SORT_FIELDS,
    description: 'Sort field; default is creation order',
  })
  @IsOptional()
  @IsIn(PLATFORM_TENANT_SORT_FIELDS)
  sortField?: PlatformTenantSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}

export class CreatePlatformTenantDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({
    description: 'Lowercase slug used for tenant routing and lookup',
  })
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  slug!: string;
}

export const PLATFORM_INVITE_ROLES = [
  TenantMemberRole.OWNER,
  TenantMemberRole.ADMIN,
] as const;

export class InvitePlatformTenantAdminDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsEmail()
  email!: string;

  @ApiProperty({
    enum: PLATFORM_INVITE_ROLES,
    enumName: 'PlatformInviteRole',
  })
  @IsIn(PLATFORM_INVITE_ROLES)
  role!: (typeof PLATFORM_INVITE_ROLES)[number];
}

export class UpdatePlatformTenantDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  customFieldsEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  publicApiWriteEnabled?: boolean;
}

export class PlatformTenantOnboardingStepsDto {
  @ApiProperty()
  adminInvited!: boolean;

  @ApiProperty()
  legalEntity!: boolean;

  @ApiProperty()
  site!: boolean;

  @ApiProperty()
  financeSettings!: boolean;

  @ApiProperty()
  firstData!: boolean;
}

export class PlatformTenantOnboardingDto {
  @ApiProperty({ type: PlatformTenantOnboardingStepsDto })
  steps!: PlatformTenantOnboardingStepsDto;

  @ApiProperty()
  doneCount!: number;

  @ApiProperty()
  totalCount!: number;

  @ApiProperty({
    enum: PLATFORM_ONBOARDING_STEP_IDS,
    nullable: true,
    description: 'First open setup step, null when setup is complete',
  })
  nextStep!: (typeof PLATFORM_ONBOARDING_STEP_IDS)[number] | null;
}

export class PlatformTenantResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  customFieldsEnabled!: boolean;

  @ApiProperty()
  publicApiWriteEnabled!: boolean;

  @ApiProperty()
  memberCount!: number;

  @ApiProperty({ type: PlatformTenantOnboardingDto })
  onboarding!: PlatformTenantOnboardingDto;

  @ApiProperty({ description: 'An active member holds the OWNER role' })
  hasOwner!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class PlatformTenantListMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class PlatformTenantListResponseDto {
  @ApiProperty({ type: [PlatformTenantResponseDto] })
  data!: PlatformTenantResponseDto[];

  @ApiProperty({ type: PlatformTenantListMetaDto })
  meta!: PlatformTenantListMetaDto;
}

export class PlatformTenantMemberResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ nullable: true, type: String })
  displayName!: string | null;

  @ApiProperty({ enum: TenantMemberRole, enumName: 'TenantMemberRole' })
  role!: TenantMemberRole;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({
    enum: ['INVITED', 'ACCEPTED'],
    nullable: true,
    description:
      'INVITED until the first sign-in; null when the status is unknown.',
  })
  invitationStatus!: 'INVITED' | 'ACCEPTED' | null;

  @ApiProperty()
  createdAt!: Date;
}

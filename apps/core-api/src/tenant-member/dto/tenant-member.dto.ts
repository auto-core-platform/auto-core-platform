import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TenantMemberRole } from '@prisma/client';

function trimIfString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function parseOptionalBoolean(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

function parseOptionalNumber(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return Number(value);
}

export class InviteTenantMemberDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: TenantMemberRole, enumName: 'TenantMemberRole' })
  @IsEnum(TenantMemberRole)
  role!: TenantMemberRole;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Sites the member gets access to; the first one becomes the active site of a new account.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  siteIds?: string[];
}

export class TenantMemberSitesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  siteIds!: string[];
}

export class UpdateTenantMemberDto {
  @ApiPropertyOptional({ enum: TenantMemberRole, enumName: 'TenantMemberRole' })
  @IsOptional()
  @IsEnum(TenantMemberRole)
  role?: TenantMemberRole;

  @ApiPropertyOptional({
    description:
      'With `role`: drop every other role of the member, also when `role` is the one already shown.',
  })
  @IsOptional()
  @IsBoolean()
  replaceRoles?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Right to collect cash and card payments; only kept for SALES members.',
  })
  @IsOptional()
  @IsBoolean()
  canCollectPayment?: boolean;

  @ApiPropertyOptional({
    description:
      'Right to approve dunning notices; only kept for ACCOUNTING members.',
  })
  @IsOptional()
  @IsBoolean()
  canApproveDunning?: boolean;
}

export class ListTenantMembersQueryDto {
  @ApiPropertyOptional({ description: 'Search by email or user name' })
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  search?: string;

  @ApiPropertyOptional({
    description: 'Include inactive memberships when true',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  includeInactive?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-based)', minimum: 1 })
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
}

export class TenantMemberAssignedRoleDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Set for the protected system roles.',
  })
  systemKey!: string | null;
}

export class TenantMemberResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  tenantId!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  email!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  firstName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  lastName?: string | null;

  @ApiProperty({ enum: TenantMemberRole, enumName: 'TenantMemberRole' })
  role!: TenantMemberRole;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  canCollectPayment!: boolean;

  @ApiProperty()
  canApproveDunning!: boolean;

  @ApiProperty({
    enum: ['INVITED', 'ACCEPTED'],
    nullable: true,
    description:
      'INVITED until the first sign-in; null when the status is unknown.',
  })
  invitationStatus!: 'INVITED' | 'ACCEPTED' | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiPropertyOptional({
    type: [TenantMemberAssignedRoleDto],
    description: 'The assigned roles; sent by the member list only.',
  })
  assignedRoles?: TenantMemberAssignedRoleDto[];
}

export class TenantMemberInviteResponseDto extends TenantMemberResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Link to set the password; null when none could be created.',
  })
  inviteLink!: string | null;

  @ApiProperty({ description: 'True when the invitation e-mail was sent.' })
  emailSent!: boolean;
}

export class TenantMembersListMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class TenantMembersListResponseDto {
  @ApiProperty({ type: [TenantMemberResponseDto] })
  data!: TenantMemberResponseDto[];

  @ApiProperty({ type: TenantMembersListMetaDto })
  meta!: TenantMembersListMetaDto;
}

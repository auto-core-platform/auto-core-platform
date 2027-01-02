import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ROLE_TEMPLATE_KEYS, type RoleTemplateKey } from '../role-templates.js';

/** The columns are 32-bit integers. */
const MAX_VERSION = 2_147_483_647;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const toNumber = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : Number(value);

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ListTenantRolesQueryDto {
  @ApiPropertyOptional({ description: 'Include archived roles when true' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeArchived?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-based)', minimum: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class CreateTenantRoleDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissionIds!: string[];

  @ApiPropertyOptional({
    enum: ROLE_TEMPLATE_KEYS,
    description: 'The ready-made role this one is copied from.',
  })
  @IsOptional()
  @IsIn(ROLE_TEMPLATE_KEYS)
  templateKey?: RoleTemplateKey;
}

export class UpdateTenantRoleDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  expectedVersion!: number;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissionIds?: string[];
}

export class ArchiveTenantRoleDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  expectedVersion!: number;
}

export class TenantRoleResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [String] })
  permissionIds!: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Set for the protected system roles.',
  })
  systemKey!: string | null;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'Members holding the role, at any site.' })
  memberCount!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The ready-made role this one was copied from.',
  })
  templateKey!: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Rights the template gained since the copy that this role does not hold; never added by themselves.',
  })
  newTemplatePermissionIds!: string[];
}

export class RoleTemplateDto {
  @ApiProperty({ enum: ROLE_TEMPLATE_KEYS })
  key!: RoleTemplateKey;

  @ApiProperty({ type: [String] })
  permissionIds!: string[];
}

export class RoleTemplatesResponseDto {
  @ApiProperty({ type: [RoleTemplateDto] })
  data!: RoleTemplateDto[];
}

export class TenantRolesListMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class TenantRolesListResponseDto {
  @ApiProperty({ type: [TenantRoleResponseDto] })
  data!: TenantRoleResponseDto[];

  @ApiProperty({ type: TenantRolesListMetaDto })
  meta!: TenantRolesListMetaDto;
}

export class MemberRoleAssignmentDto {
  @ApiProperty()
  @IsUUID('all')
  roleId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  expectedRoleVersion!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Limit the role to one site; omit or null for all sites.',
  })
  @IsOptional()
  @IsUUID('all')
  siteId?: string | null;
}

export class ReplaceMemberRolesDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_VERSION)
  expectedMemberVersion!: number;

  @ApiProperty({ type: [MemberRoleAssignmentDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => MemberRoleAssignmentDto)
  assignments!: MemberRoleAssignmentDto[];
}

export class MemberRoleResponseItemDto {
  @ApiProperty()
  roleId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  systemKey!: string | null;

  @ApiProperty()
  roleVersion!: number;

  @ApiProperty({ type: String, nullable: true })
  siteId!: string | null;
}

export class MemberRolesResponseDto {
  @ApiProperty()
  memberId!: string;

  @ApiProperty()
  authorizationVersion!: number;

  @ApiProperty({ type: [MemberRoleResponseItemDto] })
  assignments!: MemberRoleResponseItemDto[];
}

export class TenantRoleMemberDto {
  @ApiProperty()
  memberId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  firstName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastName!: string | null;

  @ApiProperty()
  isActive!: boolean;
}

export class TenantRoleMembersResponseDto {
  @ApiProperty({
    type: [TenantRoleMemberDto],
    description: 'Every member holding the role, at any site.',
  })
  data!: TenantRoleMemberDto[];
}

export class PreviewRoleAssignmentDto {
  @ApiProperty()
  @IsUUID('all')
  roleId!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID('all')
  siteId?: string | null;
}

export class PreviewMemberRolesDto {
  @ApiProperty({ type: [PreviewRoleAssignmentDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PreviewRoleAssignmentDto)
  assignments!: PreviewRoleAssignmentDto[];
}

export class SitePermissionsDto {
  @ApiProperty()
  siteId!: string;

  @ApiProperty({
    type: [String],
    description: 'What the member may additionally do at this site.',
  })
  permissionIds!: string[];
}

export class MemberPermissionSetDto {
  @ApiProperty({
    type: [String],
    description: 'Effective permissions at every site.',
  })
  permissionIds!: string[];

  @ApiProperty({ type: [SitePermissionsDto] })
  sites!: SitePermissionsDto[];
}

export class MemberRolesPreviewResponseDto {
  @ApiProperty({ type: MemberPermissionSetDto })
  before!: MemberPermissionSetDto;

  @ApiProperty({ type: MemberPermissionSetDto })
  after!: MemberPermissionSetDto;
}

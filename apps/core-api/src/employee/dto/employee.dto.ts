import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { HR_FIELD_TOO_LONG_CONTEXT } from '../../hr/dto/hr-field-limits.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmployeeRole } from '@prisma/client';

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

const LANGUAGE_CODE_RE = /^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

/** Voice-note language of an employee (BCP-47), blank becomes null. */
function MotherLanguageCodeField(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      description:
        'Preferred source language for this employee voice notes (BCP-47).',
      nullable: true,
      example: 'pl-PL',
      type: String,
    }),
    IsOptional(),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() || null : value,
    ),
    IsString(),
    Matches(LANGUAGE_CODE_RE),
  );
}

/** Hire day: a real calendar day or null. */
function HiredOnField(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({ type: String, format: 'date', nullable: true }),
    IsOptional(),
    IsCalendarDate('DATE_INVALID'),
  );
}

export class CreateEmployeeDto {
  @ApiProperty()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120, HR_FIELD_TOO_LONG_CONTEXT)
  name!: string;

  @ApiProperty({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  @IsEnum(EmployeeRole)
  role!: EmployeeRole;

  @ApiPropertyOptional({
    description:
      'Plannable in the workshop (board, planner, capacity). Default: mechanics only.',
  })
  @IsOptional()
  @IsBoolean()
  plannable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Link this employee to a User account by User.id (Postgres UUID). ' +
      'Required for mechanics so resolveMechanic() can identify them from the session.',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Home site of the initial work schedule; the caller must be a member of it. Without it: the active site.',
  })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @MotherLanguageCodeField()
  motherLanguageCode?: string | null;

  @HiredOnField()
  hiredOn?: string | null;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  annualLeaveMinutes?: number;

  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Annual leave in working days; converted server-side with the average workday of the newly created work schedule. Ignored when annualLeaveMinutes is set.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(366)
  annualLeaveDays?: number;
}

export class EmployeeSiteHandoverDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Site of the orders, or null for orders without a site.',
  })
  @ValidateIf((entry: EmployeeSiteHandoverDto) => entry.siteId !== null)
  @IsUUID()
  siteId!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Mechanic for these orders, or null to leave them unassigned.',
  })
  @ValidateIf((entry: EmployeeSiteHandoverDto) => entry.mechanicId !== null)
  @IsUUID()
  mechanicId!: string | null;
}

export class UpdateEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => trimIfString(value as unknown))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120, HR_FIELD_TOO_LONG_CONTEXT)
  name?: string;

  @ApiPropertyOptional({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  @IsOptional()
  @IsEnum(EmployeeRole)
  role?: EmployeeRole;

  @ApiPropertyOptional({
    description:
      'Plannable in the workshop (board, planner, capacity). Default: mechanics only.',
  })
  @IsOptional()
  @IsBoolean()
  plannable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Only with isActive=false or when the employee stops being plannable (role change or ' +
      'plannable=false): hand open workshop orders (SCHEDULED, INTAKE, IN_PROGRESS) to this ' +
      'active plannable employee, or null to clear the mechanic assignment. Required for the ' +
      'latter while open orders exist.',
  })
  @IsOptional()
  @IsUUID()
  reassignOpenOrdersTo?: string | null;

  @ApiPropertyOptional({
    type: [EmployeeSiteHandoverDto],
    description:
      'Only with isActive=false or when the employee stops being plannable, instead of ' +
      'reassignOpenOrdersTo: one plannable employee per site of the open orders.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => EmployeeSiteHandoverDto)
  reassignOpenOrdersBySite?: EmployeeSiteHandoverDto[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Only with isActive=true (undo of a deactivation): give these orders back to the employee, ' +
      'if they are still open and still assigned to restoreFromMechanicId.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  restoreOrderIds?: string[];

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Mechanic the orders were handed to on deactivation (null: they were left unassigned).',
  })
  @IsOptional()
  @IsUUID()
  restoreFromMechanicId?: string | null;

  @ApiPropertyOptional({
    type: [EmployeeSiteHandoverDto],
    description:
      'Undo of reassignOpenOrdersBySite, instead of restoreFromMechanicId: the same entries.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => EmployeeSiteHandoverDto)
  restoreFromBySite?: EmployeeSiteHandoverDto[];

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Link (or unlink) this employee to a User account. ' +
      'Pass the User.id (Postgres UUID) to link, or null to unlink. ' +
      'Required for mechanics to enable server-side session resolution (ADR-0014 §1).',
  })
  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @MotherLanguageCodeField()
  motherLanguageCode?: string | null;

  @HiredOnField()
  hiredOn?: string | null;

  /** Start of the service time that counts for leave; null means the hire date. */
  @HiredOnField()
  leaveServiceFrom?: string | null;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  annualLeaveMinutes?: number;

  @ApiPropertyOptional({
    description:
      'Only with isActive=false: also deactivate the linked tenant member login.',
  })
  @IsOptional()
  @IsBoolean()
  lockLogin?: boolean;

  @ApiPropertyOptional({
    description:
      'Only with isActive=true: also reactivate the linked tenant member login.',
  })
  @IsOptional()
  @IsBoolean()
  unlockLogin?: boolean;
}

export class ListEmployeesQueryDto {
  @ApiPropertyOptional({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  @IsOptional()
  @IsEnum(EmployeeRole)
  role?: EmployeeRole;

  @ApiPropertyOptional({
    description: 'Include inactive employees when true',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  includeInactive?: boolean;

  @ApiPropertyOptional({
    description:
      'Only employees whose HR data the caller may see: those of the own sites, without a site, and the caller',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBoolean(value as unknown))
  @IsBoolean()
  ownSites?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-based)', minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: 'Items per page',
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalNumber(value as unknown))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class EmployeeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  role!: EmployeeRole;

  @ApiProperty({ description: 'Effective workshop plannability.' })
  plannable!: boolean;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Site of the work schedule version in force today (else the first upcoming one). Null without a site and for a colleague without employee.details.read.',
  })
  homeSiteId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  homeSiteName?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The linked User.id for this employee, or null if not linked.',
  })
  userId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'E-mail of the linked login (same tenant only), or null.',
  })
  userEmail!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Display name of the linked login, or null when it has none.',
  })
  userDisplayName!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Boolean,
    description:
      'Whether the linked tenant member login is active, or null if no login is linked.',
  })
  loginActive!: boolean | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Preferred source language for this employee voice notes (BCP-47).',
    example: 'pl-PL',
    type: String,
  })
  motherLanguageCode!: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  hiredOn!: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Service time for leave from; null means the hire date applies.',
  })
  leaveServiceFrom!: string | null;

  @ApiProperty({ enum: ['AT', 'DE'] })
  leaveCountry!: 'AT' | 'DE';

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Twelfths of the annual allowance entitled in the leave balance year (0-12). ' +
      'Like the other leave fields null for a colleague without employee.details.read.',
    example: 12,
  })
  leaveEntitlementMonths!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'AT, 25 years of service: annual minutes to suggest (36 Werktage), or null. Never applied automatically.',
  })
  leaveRaiseMinutes!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  annualLeaveMinutes!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  carryoverMinutes!: number | null;

  @ApiProperty()
  leaveBalanceYear!: number;

  @ApiProperty({ type: Number, nullable: true })
  remainingLeaveMinutes!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Entitled allowance minutes of the leave balance year: full or pro rata in the hire year (country rule), 0 before it.',
    example: 3850,
  })
  entitledLeaveMinutes!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Average working minutes per workday of the current work schedule; basis for showing leave minutes as days.',
    example: 480,
  })
  averageWorkdayMinutes!: number | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Update with reassignOpenOrdersTo: ids of the open orders taken from this employee.',
  })
  reassignedOrderIds?: string[];

  @ApiPropertyOptional({
    description:
      'Update with restoreOrderIds: number of orders given back to this employee.',
  })
  restoredOrderCount?: number;
}

export class EmployeesListMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class EmployeesListResponseDto {
  @ApiProperty({ type: [EmployeeResponseDto] })
  data!: EmployeeResponseDto[];

  @ApiProperty({ type: EmployeesListMetaDto })
  meta!: EmployeesListMetaDto;
}

export class EmployeeDeleteResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional()
  isActive?: boolean;

  @ApiPropertyOptional()
  deleted?: boolean;
}

export class EmployeeOpenOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] })
  status!: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS';

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  siteId!: string | null;
}

export class EmployeeHandoverSiteDto {
  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Active mechanics who work at this site today.',
  })
  mechanicIds!: string[];
}

export class EmployeeOpenOrdersResponseDto {
  @ApiProperty()
  count!: number;

  @ApiProperty({ type: [EmployeeOpenOrderDto] })
  orders!: EmployeeOpenOrderDto[];

  @ApiProperty({
    type: [EmployeeHandoverSiteDto],
    description: 'Sites of the open orders; orders without a site add none.',
  })
  sites!: EmployeeHandoverSiteDto[];
}

import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopEstimateStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';

function parseQueryBoolean(value: unknown): unknown {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

/** `status=SENT,APPROVED` or a repeated `status` param; one match is enough (OR). */
function parseQueryStatusList(value: unknown): unknown {
  const parts = Array.isArray(value) ? value : [value];
  if (!parts.every((part) => typeof part === 'string')) return value;
  const list = parts
    .flatMap((part: string) => part.split(','))
    .map((part) => part.trim())
    .filter(Boolean);
  return list.length > 0 ? [...new Set(list)] : undefined;
}

/** The `status` filter: a list of statuses, any of them matches (AUT-2535). */
function StatusQueryParam(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      enum: WorkshopEstimateStatus,
      enumName: 'WorkshopEstimateStatus',
      isArray: true,
      description:
        'One or more statuses (comma separated or repeated); an estimate matches when it has any of them.',
    }),
    IsOptional(),
    Transform(({ value }: { value: unknown }) => parseQueryStatusList(value)),
    IsEnum(WorkshopEstimateStatus, { each: true }),
  );
}

/** The `deviating` filter: approved estimates over the overrun threshold whose customer was not informed (AUT-1928). */
function DeviatingQueryParam(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      type: Boolean,
      description:
        'Only approved estimates whose order is over the overrun threshold and whose customer was not informed (AUT-1928).',
    }),
    IsOptional(),
    Transform(({ value }: { value: unknown }) => parseQueryBoolean(value)),
    IsBoolean(),
  );
}

export const WORKSHOP_ESTIMATE_LIST_DEFAULT_PAGE_SIZE = 50;
export const WORKSHOP_ESTIMATE_LIST_MAX_PAGE_SIZE = 100;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** A real calendar day, and not before `sentFrom` (the MCP tool refuses the same). */
@ValidatorConstraint({ name: 'sentRange', async: false })
class SentRangeConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args?: ValidationArguments): boolean {
    const { sentFrom, sentTo } = args?.object as ListWorkshopEstimatesQueryDto;
    return (
      isCalendarDate(sentFrom) && isCalendarDate(sentTo) && sentFrom <= sentTo
    );
  }

  defaultMessage(): string {
    return 'sentFrom and sentTo must be real days as YYYY-MM-DD, and sentFrom must not be after sentTo';
  }
}

/** Query of the estimates list of the active site (AUT-795). Same filters as the MCP tool `list_estimates`. */
export class ListWorkshopEstimatesQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  orderId?: string;

  /** Without a status, versions that a newer version replaced (SUPERSEDED) are left out; ask for SUPERSEDED to see them. */
  @StatusQueryParam()
  status?: WorkshopEstimateStatus[];

  /** First day (site-local, YYYY-MM-DD) on which the estimate was sent. Needs `sentTo`. */
  @ApiPropertyOptional({ example: '2026-10-01' })
  @ValidateIf(
    (dto: ListWorkshopEstimatesQueryDto) =>
      dto.sentTo !== undefined || dto.sentFrom !== undefined,
  )
  @Matches(ISO_DATE, { message: 'sentFrom must be a date as YYYY-MM-DD' })
  @Validate(SentRangeConstraint)
  sentFrom?: string;

  /** Last day (site-local, YYYY-MM-DD) on which the estimate was sent. Needs `sentFrom`. */
  @ApiPropertyOptional({ example: '2026-10-31' })
  @ValidateIf(
    (dto: ListWorkshopEstimatesQueryDto) =>
      dto.sentTo !== undefined || dto.sentFrom !== undefined,
  )
  @Matches(ISO_DATE, { message: 'sentTo must be a date as YYYY-MM-DD' })
  @Validate(SentRangeConstraint)
  sentTo?: string;

  @DeviatingQueryParam()
  deviating?: boolean;

  /** Parsed by `resolveListLimit`: invalid values answer 400 INVALID_PAGINATION, values above the maximum are capped. */
  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: WORKSHOP_ESTIMATE_LIST_MAX_PAGE_SIZE,
    default: WORKSHOP_ESTIMATE_LIST_DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  pageSize?: string;

  /** Opaque cursor: the `next_cursor` of the previous page (or `meta.nextCursor` in cursor mode). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description:
      'Cursor mode only: free-text search across estimate number, work order number, customer name, and vehicle plate.',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Cursor mode only: field name to sort by',
  })
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({
    enum: ['asc', 'desc'],
    description: 'Cursor mode only: sort direction',
  })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({
    enum: ['offset', 'cursor'],
    description:
      'Use `cursor` for ADR-0035 keyset paging. Omit or `offset` keeps the legacy Load more contract.',
  })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    type: String,
    description: 'Cursor mode only. Default 50, maximum 100.',
  })
  @IsOptional()
  @IsString()
  limit?: string;

  @ApiPropertyOptional({
    type: String,
    description:
      'Rejected in cursor mode with 400 LIST_CURSOR_PARAM_FORBIDDEN.',
  })
  @IsOptional()
  @IsString()
  page?: string;
}

/** Query of the estimates capped-count endpoint (ADR-0035 §5). */
export class WorkshopEstimatesCappedCountQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @StatusQueryParam()
  status?: WorkshopEstimateStatus[];

  @ApiPropertyOptional({ example: '2026-10-01' })
  @ValidateIf(
    (dto: WorkshopEstimatesCappedCountQueryDto) =>
      dto.sentTo !== undefined || dto.sentFrom !== undefined,
  )
  @Matches(ISO_DATE, { message: 'sentFrom must be a date as YYYY-MM-DD' })
  @Validate(SentRangeConstraint)
  sentFrom?: string;

  @ApiPropertyOptional({ example: '2026-10-31' })
  @ValidateIf(
    (dto: WorkshopEstimatesCappedCountQueryDto) =>
      dto.sentTo !== undefined || dto.sentFrom !== undefined,
  )
  @Matches(ISO_DATE, { message: 'sentTo must be a date as YYYY-MM-DD' })
  @Validate(SentRangeConstraint)
  sentTo?: string;

  @DeviatingQueryParam()
  deviating?: boolean;
}

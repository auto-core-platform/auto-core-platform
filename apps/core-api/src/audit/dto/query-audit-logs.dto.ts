import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { AuditLogAction } from '@prisma/client';

const DATE_FILTER_PATTERN = /^\d{4}-\d{2}-\d{2}(T.+)?$/;
const DATE_FILTER_MESSAGE =
  '$property must be YYYY-MM-DD or a full ISO-8601 timestamp';

export class QueryAuditLogsDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, description: 'Page number' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    default: 20,
    minimum: 1,
    maximum: 100,
    description: 'Items per page',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({
    description: 'Filter by entity type (e.g. Customer, SalesOrder, Invoice)',
  })
  @IsOptional()
  @IsString()
  entityType?: string;

  @ApiPropertyOptional({ description: 'Filter by entity ID' })
  @IsOptional()
  @IsString()
  entityId?: string;

  @ApiPropertyOptional({
    enum: AuditLogAction,
    description: 'Filter by audit action (UPDATE, DELETE)',
  })
  @IsOptional()
  @IsEnum(AuditLogAction)
  action?: AuditLogAction;

  @ApiPropertyOptional({ description: 'Filter by actor user ID' })
  @IsOptional()
  @IsString()
  actorUserId?: string;

  @ApiPropertyOptional({
    description: 'Free-text search across entityId, actorEmail, and requestId',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Start date filter: YYYY-MM-DD or full ISO-8601 timestamp',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: DATE_FILTER_MESSAGE })
  @Matches(DATE_FILTER_PATTERN, { message: DATE_FILTER_MESSAGE })
  startDate?: string;

  @ApiPropertyOptional({
    description: 'End date filter: YYYY-MM-DD or full ISO-8601 timestamp',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: DATE_FILTER_MESSAGE })
  @Matches(DATE_FILTER_PATTERN, { message: DATE_FILTER_MESSAGE })
  endDate?: string;
}

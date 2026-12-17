import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

import { LIST_STATUS_INVALID_CONTEXT } from '../../common/validation/list-status-invalid.js';

const PURCHASE_ORDER_STATUSES = [
  'DRAFT',
  'SENT',
  'PARTIAL',
  'COMPLETED',
  'CANCELLED',
  'open',
  'in_transit',
  'all',
  'OVERDUE',
] as const;

export class FindPurchaseOrdersQueryDto {
  @ApiPropertyOptional({
    enum: PURCHASE_ORDER_STATUSES,
  })
  @IsOptional()
  @IsString()
  @IsIn(PURCHASE_ORDER_STATUSES, LIST_STATUS_INVALID_CONTEXT)
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({ enum: ['offset', 'cursor'] })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    description:
      'Opaque cursor from meta.nextCursor of the previous cursor page',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Cursor mode only. Default 50, maximum 100.',
  })
  @IsOptional()
  @IsString()
  limit?: string;
}

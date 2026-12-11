import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

/** Query of `GET /workshop/pick-list` (AUT-2051). */
export class WorkshopPickListQueryDto {
  @ApiPropertyOptional({
    description: 'Free-text search: order number, customer, plate or vehicle',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ type: String, description: 'Page number' })
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Items per page (max 100)',
  })
  @IsOptional()
  @IsString()
  pageSize?: string;

  @ApiPropertyOptional({
    description:
      'orderNo, customer, vehicle, status, partLines, requiredQty; default createdAt',
  })
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({
    description:
      'Pick progress facet, comma-separated: open (no line staged yet), partial (some lines staged)',
    example: 'open,partial',
  })
  @IsOptional()
  @Matches(/^(open|partial)(,(open|partial))*$/, {
    message: 'pickState must be open, partial or both comma-separated',
  })
  pickState?: string;
}

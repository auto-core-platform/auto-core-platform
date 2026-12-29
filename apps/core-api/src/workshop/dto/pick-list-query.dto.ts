import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import {
  PICK_LIST_WHEN_VALUES,
  type PickListWhen,
} from '../workshop-pick-window.js';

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
      'Pick progress facet, comma-separated: open (nothing picked yet), partial (something picked, also part of a line)',
    example: 'open,partial',
  })
  @IsOptional()
  @Matches(/^(open|partial)(,(open|partial))*$/, {
    message: 'pickState must be open, partial or both comma-separated',
  })
  pickState?: string;

  @ApiPropertyOptional({
    description:
      'Priority facet, comma-separated: URGENT, HIGH, NORMAL (includes orders without a priority)',
    example: 'URGENT,HIGH',
  })
  @IsOptional()
  @Matches(/^(URGENT|HIGH|NORMAL)(,(URGENT|HIGH|NORMAL))*$/, {
    message: 'priority must be URGENT, HIGH, NORMAL or a comma-separated list',
  })
  priority?: string;

  @ApiPropertyOptional({
    enum: ['waiting'],
    description:
      'Estimate filter: waiting keeps only orders whose estimate is not approved yet',
  })
  @IsOptional()
  @IsIn(['waiting'])
  approval?: 'waiting';

  @ApiPropertyOptional({
    enum: PICK_LIST_WHEN_VALUES,
    description:
      'Day filter: today (jobs in the shop and appointments today), tomorrow (next working day), all',
  })
  @IsOptional()
  @IsIn(PICK_LIST_WHEN_VALUES)
  when?: PickListWhen;
}

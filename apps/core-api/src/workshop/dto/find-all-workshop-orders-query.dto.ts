import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { LIST_STATUS_INVALID_CONTEXT } from '../../common/validation/list-status-invalid.js';
import {
  ESTIMATE_STATES_PATTERN,
  WORKSHOP_ORDER_ESTIMATE_STATES,
} from '../workshop-order-estimate-state.js';
import {
  EMPLOYEE_IDS_PATTERN,
  PERSON_IDS_PATTERN,
} from '../../employee/responsible-employee.js';
import { MAX_WORKSHOP_ORDER_SEARCH_LENGTH } from '../workshop-order-list-search.helpers.js';

const WORKSHOP_ORDER_STATUSES_PATTERN =
  /^(SCHEDULED|INTAKE|IN_PROGRESS|COMPLETED|INVOICED|CANCELLED)(,(SCHEDULED|INTAKE|IN_PROGRESS|COMPLETED|INVOICED|CANCELLED))*$/;

export class WorkshopOrderStatusScheduleFilterDto {
  @ApiPropertyOptional({
    description:
      'Comma-separated workshop order statuses (SCHEDULED, INTAKE, IN_PROGRESS, COMPLETED, INVOICED, CANCELLED). Explicit statuses always apply, also with customerId/vehicleId; without statuses those lists default to open statuses.',
  })
  @IsOptional()
  @Matches(WORKSHOP_ORDER_STATUSES_PATTERN, LIST_STATUS_INVALID_CONTEXT)
  statuses?: string;

  @ApiPropertyOptional({
    description: 'Only orders scheduled at or after this instant (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601()
  scheduledFrom?: string;

  @ApiPropertyOptional({
    description: 'Only orders scheduled before this instant (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601()
  scheduledBefore?: string;

  @ApiPropertyOptional({
    description:
      'AUT-2872: a day (YYYY-MM-DD, or `today`) in the site time zone: orders with an appointment on it, plus orders created that day without one (not SCHEDULED).',
  })
  @IsOptional()
  @Matches(/^(today|\d{4}-\d{2}-\d{2})$/)
  workshopDay?: string;

  @ApiPropertyOptional({
    description:
      'Only orders whose car is not handed over yet and whose pickup is promised at or after this instant (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601()
  pickupFrom?: string;

  @ApiPropertyOptional({
    description:
      'Only orders whose car is not handed over yet and whose pickup is promised before this instant (ISO 8601).',
  })
  @IsOptional()
  @IsISO8601()
  pickupBefore?: string;

  @ApiPropertyOptional({
    description: `Comma-separated KVA states (${WORKSHOP_ORDER_ESTIMATE_STATES.join(', ')}): only orders whose newest estimate version is in one of them.`,
  })
  @IsOptional()
  @Matches(ESTIMATE_STATES_PATTERN)
  estimateStates?: string;

  @ApiPropertyOptional({
    description:
      'AUT-4025: comma-separated mechanic ids of the order; `none` stands for orders without a mechanic.',
  })
  @IsOptional()
  @Matches(EMPLOYEE_IDS_PATTERN)
  mechanicIds?: string;

  @ApiPropertyOptional({
    description:
      'AUT-4906: comma-separated service advisor ids of the order; `none` stands for orders without one, `me` for the signed-in user.',
  })
  @IsOptional()
  @Matches(PERSON_IDS_PATTERN)
  serviceAdvisorIds?: string;

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'AUT-2034, AUT-4022: `true` returns only orders with a task waiting for parts or for the customer, or with a sent estimate that is still unanswered.',
  })
  @IsOptional()
  @IsIn(['true'])
  waitingTasks?: 'true';

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'AUT-4022: together with `workshopDay`, `true` also returns orders with an earlier appointment and orders whose pickup is promised up to the end of that day.',
  })
  @IsOptional()
  @IsIn(['true'])
  includeDue?: 'true';

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'AUT-2849: `true` returns only finished or invoiced orders whose vehicle was not handed over yet. Orders invoiced before handover tracking started count as collected.',
  })
  @IsOptional()
  @IsIn(['true'])
  readyForPickup?: 'true';

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'AUT-4021: `true` also returns the order whose number equals `search`, whatever its status, schedule, KVA state, mechanic or waiting tasks.',
  })
  @IsOptional()
  @IsIn(['true'])
  matchExactNumber?: 'true';
}

export class FindAllWorkshopOrdersQueryDto extends WorkshopOrderStatusScheduleFilterDto {
  @ApiPropertyOptional({
    description:
      'Free-text search: every word must match number, customer, vehicle, reported issue, task, mechanic or open part line',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WORKSHOP_ORDER_SEARCH_LENGTH)
  search?: string;

  @ApiPropertyOptional({ type: String, description: 'Page number' })
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Number of items per page',
  })
  @IsOptional()
  @IsString()
  pageSize?: string;

  @ApiPropertyOptional({
    description:
      'Field name to sort by; an unknown one answers 400 `LIST_SORT_UNSUPPORTED`. `scheduledStartAt`, `plate` and `mechanicId` list empty values last.',
  })
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], description: 'Sort direction' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({
    description:
      'When set, only orders for this customer are returned (open workshop statuses unless statuses is set).',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    description:
      'When set, only orders for this vehicle are returned (open workshop statuses unless statuses is set).',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({
    enum: ['offset', 'cursor'],
    description:
      'Use `cursor` for keyset paging (ADR-0035). Omit or `offset` keeps the page/pageSize contract. Cursor mode needs the X-ACP-Scope-Context header and rejects `page` / `pageSize`.',
  })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    description:
      'Opaque cursor from meta.nextCursor of the previous cursor page (implies cursor mode).',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Cursor mode only. Default 50, maximum 100.',
  })
  @IsOptional()
  @IsString()
  limit?: string;
}

export class WorkshopOrdersCappedCountQueryDto extends WorkshopOrderStatusScheduleFilterDto {
  @ApiPropertyOptional({
    description: 'Same search as the workshop order list',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WORKSHOP_ORDER_SEARCH_LENGTH)
  search?: string;

  @ApiPropertyOptional({
    description:
      'Same customer restriction as the list (open workshop statuses unless statuses is set).',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    description:
      'Same vehicle restriction as the list (open workshop statuses unless statuses is set).',
  })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;
}

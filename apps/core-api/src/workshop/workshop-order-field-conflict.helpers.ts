import { ConflictException } from '@nestjs/common';
import { WorkshopOrderStatus, type Prisma } from '@prisma/client';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';

export const WORKSHOP_ORDER_FIELD_STALE_CODE = 'WORKSHOP_ORDER_FIELD_STALE';

/** The screen shows NULL and '' alike as an empty field, so both count as "known empty". */
function knownText(
  column: 'reported_issue' | 'notes' | 'workshop_note',
  expected: string | null,
): Prisma.WorkshopOrderWhereInput {
  if (expected) return { [column]: expected };
  return { OR: [{ [column]: null }, { [column]: '' }] };
}

/**
 * One condition per field whose last known value the client sent (AUT-4018). Fields without one are not checked, so
 * edits of different fields never block each other.
 */
function expectedFieldConditions(
  dto: UpdateWorkshopOrderDto,
): Prisma.WorkshopOrderWhereInput[] {
  const conditions: Prisma.WorkshopOrderWhereInput[] = [];
  if (dto.expectedReportedIssue !== undefined) {
    conditions.push(knownText('reported_issue', dto.expectedReportedIssue));
  }
  if (dto.expectedNotes !== undefined) {
    conditions.push(knownText('notes', dto.expectedNotes));
  }
  if (dto.expectedWorkshopNote !== undefined) {
    conditions.push(knownText('workshop_note', dto.expectedWorkshopNote));
  }
  if (dto.expectedPriority !== undefined) {
    conditions.push({ priority: dto.expectedPriority });
  }
  if (dto.expectedPickupPromisedAt !== undefined) {
    conditions.push({
      pickup_promised_at:
        dto.expectedPickupPromisedAt === null
          ? null
          : new Date(dto.expectedPickupPromisedAt),
    });
  }
  if (dto.expectedServiceAdvisorId !== undefined) {
    conditions.push({ service_advisor_id: dto.expectedServiceAdvisorId });
  }
  // AUT-4906: the adviser is fixed once the order is invoiced or cancelled, also when that happens meanwhile.
  if (dto.serviceAdvisorId !== undefined) {
    conditions.push({
      status: {
        notIn: [WorkshopOrderStatus.INVOICED, WorkshopOrderStatus.CANCELLED],
      },
    });
  }
  return conditions;
}

/** Guard for the `where` of the order write, so the check and the write are one statement. */
export function expectedFieldsWhere(
  dto: UpdateWorkshopOrderDto,
): Prisma.WorkshopOrderWhereInput {
  const conditions = expectedFieldConditions(dto);
  return conditions.length > 0 ? { AND: conditions } : {};
}

/** After a write matched no row: 409 when the order still exists but no longer holds what the client knew. */
export async function assertOrderFieldsNotStale(
  client: Pick<Prisma.TransactionClient, 'workshopOrder'>,
  scope: { id: string; tenantId: string; siteId: string },
  dto: UpdateWorkshopOrderDto,
): Promise<void> {
  if (expectedFieldConditions(dto).length === 0) return;
  const where = {
    id: scope.id,
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
  };
  const select = { id: true };
  if (!(await client.workshopOrder.findFirst({ where, select }))) return;
  const unchanged = await client.workshopOrder.findFirst({
    where: { ...where, ...expectedFieldsWhere(dto) },
    select,
  });
  if (unchanged) return;
  throw new ConflictException({
    code: WORKSHOP_ORDER_FIELD_STALE_CODE,
    message: 'The workshop order field was changed since it was loaded.',
  });
}

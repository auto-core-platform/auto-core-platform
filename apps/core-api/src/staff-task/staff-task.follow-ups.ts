import {
  FollowUpStatus,
  WorkshopEstimateStatus,
  type Prisma,
} from '@prisma/client';
import { resolveGewaehrleistungStandWhere } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-due-stand.js';
import type { StaffTaskFollowUpDto } from './staff-task.dto.js';
import { dueBucket, toDayString, type SiteClock } from './staff-task.time.js';

type FollowUpDb = Pick<Prisma.TransactionClient, 'followUpEntry'>;

/**
 * The caller's open follow-ups of the existing due lists (AUT-4521): they stay where they are recorded and are only
 * read here. A case that the list already counts as done (appointment, decline) is left out.
 */
export async function listOwnFollowUps(
  db: FollowUpDb,
  scope: { tenantId: string; siteIds: readonly string[]; memberId: string },
  clock: SiteClock,
  now: Date,
): Promise<StaffTaskFollowUpDto[]> {
  const siteIds = [...scope.siteIds];
  const saleWhere = await resolveGewaehrleistungStandWhere(
    db,
    { tenantId: scope.tenantId, siteIds },
    FollowUpStatus.IN_PROGRESS,
    now,
  );
  const rows = await db.followUpEntry.findMany({
    where: {
      tenant_id: scope.tenantId,
      is_current: true,
      actor_member_id: scope.memberId,
      follow_up_on: { not: null },
      status: FollowUpStatus.IN_PROGRESS,
      OR: [
        {
          vehicle_sale: {
            is: {
              ...saleWhere,
              tenant_id: scope.tenantId,
              site_id: { in: siteIds },
            },
          },
        },
        {
          workshop_estimate_version: {
            is: {
              status: {
                in: [
                  WorkshopEstimateStatus.SENT,
                  WorkshopEstimateStatus.EXPIRED,
                ],
              },
              estimate: { site_id: { in: siteIds } },
            },
          },
        },
      ],
    },
    select: {
      id: true,
      subject_type: true,
      note: true,
      follow_up_on: true,
      vehicle_sale: { select: { id: true, sale_number: true } },
      workshop_estimate_version: {
        select: {
          estimate: {
            select: {
              workshop_order: { select: { id: true, order_number: true } },
            },
          },
        },
      },
    },
    orderBy: [{ follow_up_on: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => {
    const day = toDayString(row.follow_up_on as Date);
    const order = row.workshop_estimate_version?.estimate.workshop_order;
    const link = row.vehicle_sale
      ? {
          type: 'vehicle_sale' as const,
          id: row.vehicle_sale.id,
          label: row.vehicle_sale.sale_number,
        }
      : order
        ? {
            type: 'workshop_order' as const,
            id: order.id,
            label: order.order_number,
          }
        : null;
    return {
      id: row.id,
      // The query above reads sale and estimate subjects only.
      subject_type: row.subject_type as StaffTaskFollowUpDto['subject_type'],
      follow_up_on: day,
      note: row.note,
      bucket: dueBucket({ day, time: null }, clock),
      link,
    };
  });
}

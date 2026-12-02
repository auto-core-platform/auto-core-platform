import type { Prisma } from '@prisma/client';
import type { TyreEvaluation } from '../tyre-measurement/tyre-evaluation.js';
import { worstTyreStatus } from '../tyre-measurement/tyre-evaluation.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import type { WorkshopEstimateTyreReportSnapshot } from './workshop-estimate-snapshot.js';

export async function loadLatestWorkshopEstimateTyreReport(
  tx: Prisma.TransactionClient,
  scope: EstimateScope,
  workshopOrderId: string,
): Promise<WorkshopEstimateTyreReportSnapshot | null> {
  const row = await tx.tyreMeasurement.findFirst({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      workshop_order_id: workshopOrderId,
    },
    orderBy: [{ measured_at: 'desc' }, { id: 'desc' }],
    include: {
      wheels: {
        where: { tenant_id: scope.tenantId },
        orderBy: { position: 'asc' },
        include: {
          media: {
            select: {
              storage_bucket: true,
              storage_key: true,
              mime_type: true,
            },
          },
        },
      },
    },
  });
  if (!row) {
    return null;
  }
  return {
    measured_at: row.measured_at.toISOString(),
    country: row.country,
    weight_class: row.weight_class,
    weight_class_source: row.weight_class_source,
    source: row.source,
    worst_status: worstTyreStatus(
      row.wheels.map(
        (wheel) => (wheel.evaluation as unknown as TyreEvaluation).status,
      ),
    ),
    wheels: row.wheels.map((wheel) => ({
      position: wheel.position,
      tread_inner_mm:
        wheel.tread_inner_mm === null ? null : Number(wheel.tread_inner_mm),
      tread_middle_mm: Number(wheel.tread_middle_mm),
      tread_outer_mm:
        wheel.tread_outer_mm === null ? null : Number(wheel.tread_outer_mm),
      brand: wheel.brand,
      model: wheel.model,
      size: wheel.size,
      dot: wheel.dot,
      season: wheel.season,
      construction: wheel.construction,
      winter_marking: wheel.winter_marking,
      evaluation: wheel.evaluation as unknown as TyreEvaluation,
      photo: wheel.media
        ? {
            storage_bucket: wheel.media.storage_bucket,
            storage_key: wheel.media.storage_key,
            mime_type: wheel.media.mime_type,
          }
        : null,
    })),
  };
}

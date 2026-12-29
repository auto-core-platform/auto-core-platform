import { Inject, Injectable } from '@nestjs/common';
import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopDeclinedWorkDto } from './dto/workshop-declined-work.dto.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

export type DecidedVersion = {
  estimate_id: string;
  status: WorkshopEstimateStatus;
  declined_task_ids: string[];
  snapshot: Prisma.JsonValue;
  approvals: Array<{ decided_at: Date }>;
  estimate: {
    estimate_number: string;
    workshop_order: { id: string; order_number: string };
  };
};

function grossOfTask(snapshot: WorkshopEstimateSnapshot, taskId: string) {
  return snapshot.lines
    .filter((line) => line.task_id === taskId)
    .reduce((sum, line) => sum.add(line.gross), new Prisma.Decimal(0))
    .toFixed(2);
}

/** Applies one decided version on top of the earlier ones of its estimate. */
function applyDecision(
  version: DecidedVersion,
  approved: Set<string>,
  declined: Map<string, WorkshopDeclinedWorkDto>,
): void {
  const snapshot = version.snapshot as WorkshopEstimateSnapshot | null;
  const decidedAt = version.approvals[0]?.decided_at;
  if (!snapshot?.selection || !decidedAt) return;
  const wholeDecline = version.status === WorkshopEstimateStatus.DECLINED;
  const declinedHere = new Set(version.declined_task_ids);
  for (const task of snapshot.selection.tasks) {
    const key = `${version.estimate_id}:${task.task_id}`;
    const isDeclined = wholeDecline
      ? !approved.has(key)
      : declinedHere.has(task.task_id);
    if (!isDeclined) {
      // A later approval settles an earlier decline; a later decline keeps earlier approvals.
      if (!wholeDecline) {
        approved.add(key);
        declined.delete(key);
      }
      continue;
    }
    declined.set(key, {
      title: task.title,
      declined_at: decidedAt.toISOString(),
      gross: grossOfTask(snapshot, task.task_id),
      estimate_number: version.estimate.estimate_number,
      workshop_order_id: version.estimate.workshop_order.id,
      order_number: version.estimate.workshop_order.order_number,
    });
  }
}

/** `versions` ascending by version number. Newest decline first. */
export function declinedWorkOf(
  versions: DecidedVersion[],
): WorkshopDeclinedWorkDto[] {
  const approved = new Set<string>();
  const declined = new Map<string, WorkshopDeclinedWorkDto>();
  for (const version of versions) applyDecision(version, approved, declined);
  return [...declined.values()].sort((a, b) =>
    b.declined_at.localeCompare(a.declined_at),
  );
}

/** AUT-3886: recommended work the customer declined, found on the vehicle at the next visit. */
@Injectable()
export class WorkshopDeclinedWorkService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  async listForVehicle(vehicleId: string): Promise<WorkshopDeclinedWorkDto[]> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const versions = await this.prisma.workshopEstimateVersion.findMany({
      where: {
        tenant_id: scope.tenantId,
        status: {
          in: [
            WorkshopEstimateStatus.APPROVED,
            WorkshopEstimateStatus.DECLINED,
          ],
        },
        estimate: {
          site_id: scope.siteId,
          workshop_order: { vehicle_id: vehicleId },
        },
      },
      orderBy: { version: 'asc' },
      select: {
        estimate_id: true,
        status: true,
        declined_task_ids: true,
        snapshot: true,
        // A withdrawn answer stays on the version (AUT-3892); its date is not the decline's.
        approvals: {
          where: { revoked_at: null },
          select: { decided_at: true },
          take: 1,
        },
        estimate: {
          select: {
            estimate_number: true,
            workshop_order: { select: { id: true, order_number: true } },
          },
        },
      },
    });
    return declinedWorkOf(versions);
  }
}

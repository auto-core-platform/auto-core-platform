import { buildSellerSnapshot } from '../invoices/invoice-snapshot-v2.helpers.js';
import { renderWithdrawalTexts } from './distance-contract/withdrawal-text.render.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { NotFoundException } from '@nestjs/common';
import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { toMoney } from '../invoices/invoice-snapshot-v2.helpers.js';
import { computeEstimateDeviation } from './workshop-estimate-list-deviation.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WithdrawalTextSource } from './distance-contract/withdrawal-text.source.js';
import type {
  WorkshopEstimateDraftPreviewDto,
  WorkshopEstimateResponseDto,
  WorkshopEstimateVersionDetailDto,
} from './dto/workshop-estimate-response.dto.js';
import { isCustomerEstimateSendEnabled } from './workshop-estimate.constants.js';
import {
  buildWorkshopEstimateLines,
  buildCurrentEstimateForBaseline,
  buildWorkshopEstimateTotals,
  collectEstimateCustomerSendBlockers,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import {
  computeWorkshopEstimateOverrun,
  DEFAULT_OVERRUN_THRESHOLD_PCT,
  type WorkshopEstimateOverrunWarning,
} from './workshop-estimate-overrun.helpers.js';
import {
  detectChangeSinceSend,
  type SentEstimateContent,
} from './workshop-estimate-sent-change.js';
import type { WorkshopEstimateOverrunService } from './workshop-estimate-overrun.service.js';
import { findOrderInScope } from './workshop-estimate-order-access.js';
import {
  isOnlineOrderAllowed,
  needsIntakeQuestion,
} from './workshop-estimate-online-order.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import type { EstimateScope } from './workshop-estimate-scope.js';
import {
  workshopEstimateVersionSummarySelect,
  toWorkshopEstimateDto,
  toWorkshopEstimateDraftPreviewDto,
  toWorkshopEstimateVersionDetailDto,
} from './workshop-estimate-response.mapper.js';
import { approvedSnapshot } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import {
  expireDueEstimateVersions,
  isDueForExpiry,
} from './workshop-estimate-version-expiry.js';

type ObservedOverrun = Awaited<
  ReturnType<WorkshopEstimateOverrunService['observe']>
>;

/** The customer notice of an observed overrun, in the shape the deviation computation of the list takes. */
function deviationOverrunOf(overrun: ObservedOverrun) {
  if (!overrun) return null;
  return {
    notified_at: overrun.notified_at ? new Date(overrun.notified_at) : null,
    notified_amount_gross:
      overrun.notified_amount_gross === null
        ? null
        : new Prisma.Decimal(overrun.notified_amount_gross),
  };
}

/** Deviation of the current gross from the approved gross, computed like the estimates list (AUT-2719). */
function estimateDeviationOf(
  approvedGross: Parameters<typeof toMoney>[0],
  currentGross: Parameters<typeof toMoney>[0],
  thresholdPct: string,
  overrun: ObservedOverrun,
) {
  return computeEstimateDeviation({
    approvedGross: toMoney(approvedGross),
    currentGross: toMoney(currentGross),
    thresholdPct,
    overrun: deviationOverrunOf(overrun),
  });
}

export async function readWorkshopEstimate(
  prisma: PrismaService,
  overruns: WorkshopEstimateOverrunService,
  withdrawalTexts: WithdrawalTextSource,
  scope: EstimateScope,
  estimateId: string,
): Promise<WorkshopEstimateResponseDto> {
  const now = new Date();
  await expireDueEstimateVersions(prisma, scope.tenantId, estimateId, now);

  const estimate = await prisma.workshopEstimate.findFirst({
    where: {
      id: estimateId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    select: {
      id: true,
      workshop_order_id: true,
      estimate_number: true,
      year: true,
      createdAt: true,
      site: { select: { legal_entity: true } },
      versions: {
        orderBy: { version: 'asc' },
        select: workshopEstimateVersionSummarySelect(scope.tenantId),
      },
    },
  });
  if (!estimate) {
    throw new NotFoundException('Workshop estimate not found');
  }

  const [order, approved, settings, pricing] = await Promise.all([
    findOrderInScope(prisma, scope, estimate.workshop_order_id),
    prisma.workshopEstimateVersion.findFirst({
      where: {
        tenant_id: scope.tenantId,
        estimate_id: estimateId,
        status: WorkshopEstimateStatus.APPROVED,
      },
      orderBy: { version: 'desc' },
      select: { id: true, snapshot: true, declined_task_ids: true },
    }),
    prisma.financeSettings.findFirst({
      where: { tenant_id: scope.tenantId },
      select: { estimate_overrun_threshold_pct: true },
    }),
    loadEstimatePricing(prisma, scope.tenantId, scope.siteId),
  ]);

  const thresholdPct =
    settings?.estimate_overrun_threshold_pct.toFixed(2) ??
    DEFAULT_OVERRUN_THRESHOLD_PCT;
  const baseline = approved?.snapshot
    ? approvedSnapshot(
        approved.snapshot as unknown as WorkshopEstimateSnapshot,
        approved.declined_task_ids,
      )
    : null;
  const current = baseline
    ? buildCurrentEstimateForBaseline(
        collectEstimateSourceLines(order.tasks),
        baseline,
        pricing,
      )
    : null;
  const warning: WorkshopEstimateOverrunWarning | null =
    baseline && current
      ? computeWorkshopEstimateOverrun({
          approved: {
            total_gross: baseline.totals.total_gross,
            lines: baseline.lines,
          },
          currentLines: current.lines,
          currentTotalGross: current.totalGross,
          thresholdPct,
        })
      : null;
  const overrun = approved
    ? await overruns.observe(scope.tenantId, approved.id, warning)
    : null;

  const sourceLines = collectEstimateSourceLines(order.tasks);
  const customerSendBlockers = collectEstimateCustomerSendBlockers(sourceLines);
  const { total_gross: liveTotalGross } = buildWorkshopEstimateTotals(
    buildWorkshopEstimateLines(sourceLines, pricing),
  );

  // The same computation as the estimates list, so the order page and the list never disagree (AUT-2719).
  const deviation =
    baseline && current
      ? estimateDeviationOf(
          baseline.totals.total_gross,
          current.totalGross,
          thresholdPct,
          overrun,
        )
      : undefined;

  // The newest version still waiting for the customer; an invoiced order can no longer send another one.
  const sent =
    order.status === WorkshopOrderStatus.INVOICED
      ? undefined
      : estimate.versions.findLast(
          (version) => version.status === WorkshopEstimateStatus.SENT,
        );
  const changedSinceSend = sent
    ? await readChangeSinceSend(prisma, scope, sent.id, order.tasks, pricing)
    : null;

  return toWorkshopEstimateDto({
    changedSinceSend,
    estimate,
    overrun,
    deviation,
    sendEnabled: isCustomerEstimateSendEnabled(),
    intakeQuestionRequired: needsIntakeQuestion(
      resolveEstimateRecipient(order)?.type,
      order,
    ),
    remoteLinkBlocked: !isOnlineOrderAllowed(
      resolveEstimateRecipient(order)?.type ?? '',
      order,
    ),
    remoteLinkOrderPossible:
      renderWithdrawalTexts(
        withdrawalTexts,
        buildSellerSnapshot(estimate.site.legal_entity),
      ) !== null,
    thresholdPct,
    liveTotalGross,
    customerSendBlockers,
  });
}

async function readChangeSinceSend(
  prisma: PrismaService,
  scope: EstimateScope,
  versionId: string,
  tasks: Parameters<typeof detectChangeSinceSend>[0],
  pricing: Parameters<typeof detectChangeSinceSend>[2],
) {
  const version = await prisma.workshopEstimateVersion.findFirst({
    where: { id: versionId, tenant_id: scope.tenantId },
    select: { snapshot: true },
  });
  const snapshot = version?.snapshot as unknown as
    SentEstimateContent | null | undefined;
  if (!snapshot?.lines || !snapshot.totals) return null;
  const change = detectChangeSinceSend(tasks, snapshot, pricing);
  return change ? { versionId, ...change } : null;
}

export async function readWorkshopEstimateVersion(
  prisma: PrismaService,
  scope: EstimateScope,
  versionId: string,
): Promise<WorkshopEstimateVersionDetailDto> {
  const version = await prisma.workshopEstimateVersion.findFirst({
    where: {
      id: versionId,
      tenant_id: scope.tenantId,
      estimate: { site_id: scope.siteId },
    },
    select: {
      ...workshopEstimateVersionSummarySelect(scope.tenantId),
      estimate_id: true,
      snapshot: true,
      estimate: {
        select: {
          id: true,
          estimate_number: true,
          workshop_order_id: true,
        },
      },
    },
  });
  if (!version) {
    throw new NotFoundException('Workshop estimate version not found');
  }

  const now = new Date();
  await expireDueEstimateVersions(
    prisma,
    scope.tenantId,
    version.estimate_id,
    now,
  );
  const status = isDueForExpiry(version, now)
    ? WorkshopEstimateStatus.EXPIRED
    : version.status;

  let draftPreview: WorkshopEstimateDraftPreviewDto | null = null;
  if (version.status === WorkshopEstimateStatus.DRAFT) {
    const order = await findOrderInScope(
      prisma,
      scope,
      version.estimate.workshop_order_id,
    );
    const lines = buildWorkshopEstimateLines(
      collectEstimateSourceLines(order.tasks),
      await loadEstimatePricing(prisma, scope.tenantId, scope.siteId),
    );
    draftPreview = toWorkshopEstimateDraftPreviewDto(
      lines,
      buildWorkshopEstimateTotals(lines),
    );
  }

  return toWorkshopEstimateVersionDetailDto({
    version: { ...version, status },
    estimate: version.estimate,
    draftPreview,
  });
}

import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import {
  AuditLogAction,
  CostBearer,
  Prisma,
  WarrantyClaimStatus,
  WarrantyClaimType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { WarrantyAnswerImportResponseDto } from './dto/warranty-setting.dto.js';
import {
  WARRANTY_ANSWER_INVALID,
  mergeAnswerRows,
  parseWarrantyAnswers,
  type WarrantyAnswerRow,
} from './warranty-answer.parse.js';
import {
  claimShortfall,
  isPromisedAmountPossible,
} from './warranty-claim.partial.js';
import { assertWarrantyClaimAccess } from './warranty-claim.rules.js';
import { loadBrandConfig } from './warranty-context.loader.js';

type Result = 'updated' | 'unchanged' | 'NOT_OPEN' | 'AMOUNT_NOT_POSSIBLE';

interface ClaimState {
  id: string;
  type: WarrantyClaimType;
  status: WarrantyClaimStatus;
  decision_outcome: WarrantyClaimStatus | null;
  decision_note: string | null;
  claimed_amount_net: Prisma.Decimal | null;
  approved_amount_net: Prisma.Decimal | null;
  difference_bearer: CostBearer | null;
}

/** AUT-4229: a rejection promises nothing, so an amount above the claimed one is left out of it. */
function answeredAmount(
  claim: ClaimState,
  row: WarrantyAnswerRow,
): Prisma.Decimal | null {
  if (!row.amount) return null;
  const amount = new Prisma.Decimal(row.amount);
  const above = claim.claimed_amount_net?.lt(amount);
  return row.outcome === 'REJECTED' && above ? null : amount;
}

/** Reason and amount of the answer where they differ from the claim. */
function answerChanges(
  claim: ClaimState,
  row: WarrantyAnswerRow,
): Prisma.WarrantyClaimUpdateManyMutationInput {
  const amount = answeredAmount(claim, row);
  const changes: Prisma.WarrantyClaimUpdateManyMutationInput = {};
  if (row.reason && row.reason !== claim.decision_note) {
    changes.decision_note = row.reason;
  }
  if (amount && !claim.approved_amount_net?.equals(amount)) {
    changes.approved_amount_net = amount;
    // AUT-4229: without a difference there is nobody to bear it.
    if (
      claim.difference_bearer &&
      !claimShortfall(claim.claimed_amount_net, amount)
    ) {
      changes.difference_bearer = null;
    }
  }
  return changes;
}

/**
 * AUT-4229: an approval from the file follows the same rule as a typed one. A claim it approves is
 * also checked for the amount it already carries.
 */
function fitsClaim(
  claim: ClaimState,
  open: boolean,
  changes: Prisma.WarrantyClaimUpdateManyMutationInput,
): boolean {
  const amount =
    changes.approved_amount_net instanceof Prisma.Decimal
      ? changes.approved_amount_net
      : open
        ? claim.approved_amount_net
        : null;
  return (
    !amount || isPromisedAmountPossible(claim.claimed_amount_net, amount, true)
  );
}

/** What the answer changes on the claim, or why it changes nothing. */
function plan(
  claim: ClaimState,
  row: WarrantyAnswerRow & { outcome: 'APPROVED' | 'REJECTED' },
): Result | { data: Prisma.WarrantyClaimUpdateManyMutationInput } {
  const open = claim.status === WarrantyClaimStatus.SUBMITTED_EXTERNALLY;
  if (!open && claim.decision_outcome !== row.outcome) return 'NOT_OPEN';
  const changes = answerChanges(claim, row);
  if (!open) {
    if (!Object.keys(changes).length) return 'unchanged';
    // A closed claim is read-only.
    if (claim.status === WarrantyClaimStatus.CLOSED) return 'NOT_OPEN';
  }
  if (row.outcome === 'APPROVED' && !fitsClaim(claim, open, changes)) {
    return 'AMOUNT_NOT_POSSIBLE';
  }
  return {
    data: open
      ? {
          ...changes,
          status: row.outcome,
          decision_outcome: row.outcome,
          decision_date: new Date(`${viennaToday()}T00:00:00.000Z`),
        }
      : changes,
  };
}

/** AUT-4583: takes the manufacturer's decisions over from a file. The same file twice changes nothing. */
@Injectable()
export class WarrantyAnswerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
  ) {}

  async import(
    brandId: number,
    buffer: Buffer,
  ): Promise<WarrantyAnswerImportResponseDto> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const config = await loadBrandConfig(this.prisma, tenantId, brandId);
    if (!config?.answer) {
      throw new UnprocessableEntityException({
        code: WARRANTY_ANSWER_INVALID,
        message: 'The brand has no column assignment for answer files.',
      });
    }
    const { rows, conflicting } = mergeAnswerRows(
      parseWarrantyAnswers(buffer, config.answer),
    );
    const result: WarrantyAnswerImportResponseDto = {
      updated: 0,
      unchanged: 0,
      unknown: [],
      skipped: conflicting.map((number) => ({
        number,
        reason: 'CONFLICTING_ROWS' as const,
      })),
    };
    const actorUserId = await this.findActorId(tenantId);
    for (const row of rows) {
      const applied = await this.take(row, {
        tenantId,
        siteId,
        brandId,
        actorUserId,
      });
      if (applied === 'updated' || applied === 'unchanged')
        result[applied] += 1;
      else if (applied === 'UNKNOWN') result.unknown.push(row.number);
      else result.skipped.push({ number: row.number, reason: applied });
    }
    return result;
  }

  private async findActorId(tenantId: string): Promise<string | undefined> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const actor = await this.prisma.user.findFirst({
      where: {
        firebaseUid: authUser?.userId ?? '',
        active_tenant_id: tenantId,
      },
      select: { id: true },
    });
    return actor?.id;
  }

  /** One line of the file: finds its claim by the manufacturer's number and applies the answer. */
  private async take(
    row: WarrantyAnswerRow,
    scope: {
      tenantId: string;
      siteId: string;
      brandId: number;
      actorUserId: string | undefined;
    },
  ): Promise<
    Result | 'UNKNOWN' | 'AMBIGUOUS' | 'UNKNOWN_STATUS' | 'BAD_AMOUNT'
  > {
    const matches = await this.prisma.warrantyClaim.findMany({
      where: {
        tenant_id: scope.tenantId,
        external_reference: row.number,
        workshop_order: {
          site_id: scope.siteId,
          vehicle: { make_brand_id: scope.brandId },
        },
      },
      select: { id: true },
      take: 2,
    });
    const { outcome } = row;
    if (!matches.length) return 'UNKNOWN';
    if (matches.length > 1) return 'AMBIGUOUS';
    if (!outcome) return 'UNKNOWN_STATUS';
    if (row.amount === undefined) return 'BAD_AMOUNT';
    return this.apply(
      scope.tenantId,
      matches[0].id,
      { ...row, outcome },
      scope.actorUserId,
    );
  }

  private apply(
    tenantId: string,
    claimId: string,
    row: WarrantyAnswerRow & { outcome: 'APPROVED' | 'REJECTED' },
    actorUserId: string | undefined,
  ): Promise<Result> {
    return this.prisma.$transaction(async (tx) => {
      const claim = await tx.warrantyClaim.findFirstOrThrow({
        where: { id: claimId, tenant_id: tenantId },
        select: {
          id: true,
          type: true,
          status: true,
          decision_outcome: true,
          decision_note: true,
          claimed_amount_net: true,
          approved_amount_net: true,
          difference_bearer: true,
          updatedAt: true,
        },
      });
      const next = plan(claim, row);
      if (typeof next === 'string') return next;
      // Guarded by the version read above, so a save in between is not overwritten.
      const written = await tx.warrantyClaim.updateMany({
        where: {
          id: claimId,
          tenant_id: tenantId,
          updatedAt: claim.updatedAt,
        },
        data: next.data,
      });
      if (written.count !== 1) return 'NOT_OPEN';
      await this.auditService.recordTenantMutation(
        {
          entityType: 'WarrantyClaim',
          entityId: claimId,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: 'API',
          before: JSON.parse(JSON.stringify(claim)) as Record<string, unknown>,
          after: JSON.parse(
            JSON.stringify({ ...claim, ...next.data }),
          ) as Record<string, unknown>,
        },
        tx,
      );
      return 'updated';
    });
  }
}

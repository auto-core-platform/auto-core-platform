import { Injectable, Logger } from '@nestjs/common';
import { InvoiceStatus, type Prisma } from '@prisma/client';
import { LONG_TRANSACTION } from '../common/prisma/run-with-transaction-retry.js';
import { resolveInvoiceOwnershipFromSource } from '../invoices/invoice-ownership.resolver.js';
import { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { buildEInvoiceCandidate } from './e-invoice-candidate.js';
import type { EInvoicePreflight } from './e-invoice-commit.js';
import { EInvoicePreviewStale } from './e-invoice-errors.js';
import { loadEInvoiceFacts } from './e-invoice-facts.js';
import { assertEInvoiceIssuanceAllowed } from './e-invoice-issuance.gate.js';
import { previewInvoiceNumber } from './e-invoice-number-preview.js';
import { EInvoiceValidator } from './e-invoice-validator.js';

/** A candidate the preflight read without locks; null when the document is issued ordinarily. */
export type EInvoicePreparedCandidate = ReturnType<
  typeof buildEInvoiceCandidate
> | null;

/** One repeat for a preview that another issue or a source edit overtook (ADR-0054 §4). */
const MAX_ATTEMPTS = 2;

/** True when this seller can issue structured at all; everything else skips the preflight. */
export async function isEInvoiceActive(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
): Promise<boolean> {
  const setting = await tx.legalEntityEInvoiceSetting.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      entitled: true,
      enabled: true,
    },
    select: { legal_entity_id: true },
  });
  return Boolean(setting);
}

function findDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  authorizedSiteIds: string[],
) {
  return tx.invoice.findFirst({
    where: {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: { in: authorizedSiteIds },
      status: InvoiceStatus.DRAFT,
    },
    include: {
      items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
      customer: true,
      vehicle: true,
      workshop_order: true,
    },
  });
}

type Draft = NonNullable<Awaited<ReturnType<typeof findDraft>>>;

@Injectable()
export class EInvoiceIssuanceService {
  private readonly logger = new Logger(EInvoiceIssuanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshotCommit: InvoiceSnapshotCommitService,
    private readonly validator: EInvoiceValidator,
  ) {}

  /**
   * Preflight outside the commit transaction: read, serialize once and validate once per
   * candidate, then commit. A stale candidate is rolled back and checked again.
   */
  async run<T>(
    prepare: (
      tx: Prisma.TransactionClient,
    ) => Promise<EInvoicePreparedCandidate>,
    commit: (preflight: EInvoicePreflight | null) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const startedAt = performance.now();
      const candidate = await this.prisma.$transaction(
        prepare,
        LONG_TRANSACTION,
      );
      const preflight = candidate
        ? {
            candidate,
            evidence: await this.validator.validate(
              candidate.profile,
              candidate.xml,
            ),
            checkedAt: new Date(),
          }
        : null;
      const preflightMs = performance.now() - startedAt;
      try {
        const committedFrom = performance.now();
        const result = await commit(preflight);
        if (preflight) {
          this.logger.log(
            `E-invoice issued: attempt ${attempt}, preflight ${preflightMs.toFixed(0)} ms, commit transaction ${(performance.now() - committedFrom).toFixed(0)} ms.`,
          );
        }
        return result;
      } catch (error) {
        if (
          !(error instanceof EInvoicePreviewStale) ||
          attempt >= MAX_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  /** The preflight of a stored draft: sales and workshop invoices. */
  draftCandidate(
    tenantId: string,
    invoiceId: string,
    authorizedSiteIds: string[],
  ): (tx: Prisma.TransactionClient) => Promise<EInvoicePreparedCandidate> {
    return async (tx) => {
      const draft = await findDraft(tx, tenantId, invoiceId, authorizedSiteIds);
      // Missing or issued documents are reported by the commit path, as before.
      const sourceId = draft?.sales_order_id ?? draft?.workshop_order_id;
      if (!draft || !sourceId) return null;
      return this.candidateFor(tx, draft, sourceId, authorizedSiteIds);
    };
  }

  private async candidateFor(
    tx: Prisma.TransactionClient,
    draft: Draft,
    sourceId: string,
    authorizedSiteIds: string[],
  ): Promise<EInvoicePreparedCandidate> {
    const tenantId = draft.tenant_id;
    const ownership = await resolveInvoiceOwnershipFromSource(
      tx,
      tenantId,
      authorizedSiteIds,
      draft,
    );
    const { siteId, legalEntityId } = ownership;
    if (!(await isEInvoiceActive(tx, tenantId, legalEntityId))) return null;
    const prepared = await this.snapshotCommit.prepareV2Snapshot({
      tx,
      tenantId,
      invoice: draft,
      invoiceNumber: draft.invoice_number ?? '',
      lockInvoiceRow: false,
      lockLogo: false,
      commitmentContext: {
        tenantId,
        sourceIdentity: draft,
        authorizedSiteIds,
        ownership,
        issueDate: new Date(),
      },
    });
    const structured = await assertEInvoiceIssuanceAllowed(tx, {
      tenantId,
      legalEntityId,
      customer: draft.customer,
      invoiceId: draft.id,
      supplyDate: prepared.supplyTo,
      taxMode: draft.tax_mode,
    });
    if (!structured) return null;
    return buildEInvoiceCandidate(
      {
        tenantId,
        siteId,
        legalEntityId,
        sourceId,
        draftVersion: draft.updatedAt.toISOString(),
        profile: structured.profile,
        snapshot: prepared.snapshot,
        facts: await loadEInvoiceFacts(tx, tenantId, legalEntityId, draft),
      },
      draft.invoice_number ??
        (await previewInvoiceNumber(tx, tenantId, ownership)),
    );
  }
}

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { buildEInvoiceCandidate } from '../../e-invoice/e-invoice-candidate.js';
import { loadEInvoiceFacts } from '../../e-invoice/e-invoice-facts.js';
import {
  type EInvoicePreparedCandidate,
  isEInvoiceActive,
} from '../../e-invoice/e-invoice-issuance.service.js';
import { previewInvoiceNumber } from '../../e-invoice/e-invoice-number-preview.js';
import { collectiveFactSource } from '../../invoices/collective/collective-invoice-e-invoice.js';
import { prepareCollectiveInvoice } from '../../invoices/collective/collective-invoice-snapshot.js';
import type { CollectiveIssueRequest } from './collective-invoice-issue.js';
import { toCollectiveInput } from './collective-invoice-lines.js';
import {
  loadCollectiveSource,
  requirePart,
} from './collective-invoice-source.js';

/**
 * AUT-4542: the preflight of a collective invoice (ADR-0054). It takes no locks; null when the invoice is issued
 * ordinarily. The invoice id is new on every call, so the fingerprint is the source.
 */
export function collectiveCandidate(
  { scope, dto }: CollectiveIssueRequest,
  legalEntityId: string,
): (tx: Prisma.TransactionClient) => Promise<EInvoicePreparedCandidate> {
  return async (tx) => {
    const { tenantId } = scope;
    if (!(await isEInvoiceActive(tx, tenantId, legalEntityId))) return null;
    const issueDate = new Date();
    const source = await loadCollectiveSource(tx, scope);
    const part = requirePart(source, dto.fingerprint);
    const input = toCollectiveInput(source, part, {
      id: randomUUID(),
      issueDate,
    });
    const prepared = await prepareCollectiveInvoice(tx, input, {
      lockLogo: false,
    });
    if (!prepared.eInvoiceProfile) return null;
    const { siteId } = input;
    return buildEInvoiceCandidate(
      {
        tenantId,
        siteId,
        legalEntityId,
        sourceId: part.fingerprint,
        draftVersion: prepared.invoiceDate.toISOString(),
        profile: prepared.eInvoiceProfile,
        snapshot: prepared.snapshot,
        facts: await loadEInvoiceFacts(
          tx,
          tenantId,
          legalEntityId,
          collectiveFactSource(prepared.snapshot, input.recipient.id),
        ),
      },
      await previewInvoiceNumber(
        tx,
        tenantId,
        { siteId, legalEntityId },
        issueDate,
      ),
    );
  };
}

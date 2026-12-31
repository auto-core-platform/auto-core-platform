import { InvoiceOrigin, type Prisma } from '@prisma/client';
import { buildEInvoiceCandidate } from '../e-invoice/e-invoice-candidate.js';
import { eInvoiceFactsIncomplete } from '../e-invoice/e-invoice-errors.js';
import {
  type EInvoiceFactSource,
  loadCorrectionFacts,
} from '../e-invoice/e-invoice-facts.js';
import { assertEInvoiceIssuanceAllowed } from '../e-invoice/e-invoice-issuance.gate.js';
import type { EInvoicePreparedCandidate } from '../e-invoice/e-invoice-issuance.service.js';
import type { EInvoiceCorrection } from '../finance/einvoice/einvoice-credit-note.js';
import { collectiveEInvoiceUnsupported } from '../invoices/collective/collective-invoice-snapshot.js';
import {
  INVOICE_BRANDED_TEMPLATE_VERSION,
  type InvoiceSnapshotV2,
} from '../invoices/invoice-snapshot-v2.js';
import type { IssuedInvoiceSnapshot } from '../invoices/invoice-snapshot-v3.js';
import {
  calendarYearInTimeZone,
  formatInvoiceNumber,
} from '../sales/helpers/invoice-number.helpers.js';
import {
  nextCreditNoteNumber,
  seriesYear,
} from './credit-note-series.helpers.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

export function creditNoteCorrection(
  original: IssuedInvoiceSnapshot,
  snapshot: CreditNoteSnapshotV2,
  draftLines: readonly { originalItemId: string; netAmount?: unknown }[],
): EInvoiceCorrection {
  return {
    reference: snapshot.original_document,
    // The writer reads no field that differs, and a collective invoice is refused before it runs.
    original: { ...original, schema_version: 2 },
    amountOnlyLineIds: draftLines
      .filter((line) => line.netAmount !== undefined)
      .map((line) => line.originalItemId),
  };
}

/**
 * The number `generateCreditNoteNumber` would give now, read without a lock and without creating or
 * advancing anything (ADR-0054 §4).
 */
export async function previewCreditNoteNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  owner: { legalEntityId: string; creditDate: Date; timeZone: string },
): Promise<string> {
  const settings = await tx.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: owner.legalEntityId },
    select: { credit_note_prefix: true },
  });
  if (!settings) {
    throw eInvoiceFactsIncomplete('Credit note numbering is not configured.');
  }
  const prefix = settings.credit_note_prefix;
  const year = calendarYearInTimeZone(owner.creditDate, owner.timeZone);
  return formatInvoiceNumber(
    prefix,
    year,
    await nextCreditNoteNumber(
      tx,
      tenantId,
      owner.legalEntityId,
      seriesYear(prefix, year),
    ),
  );
}

/** The preflight of a credit note; null when it is issued ordinarily. */
export async function creditNoteCandidate(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    creditNote: {
      id: string;
      site_id: string;
      legal_entity_id: string;
      date: Date;
      updatedAt: Date;
    };
    invoice: EInvoiceFactSource & {
      origin: InvoiceOrigin | null;
      supply_date_to: Date | null;
      date: Date;
      tax_mode: InvoiceSnapshotV2['tax_mode'];
      customer: Parameters<typeof assertEInvoiceIssuanceAllowed>[1]['customer'];
    };
    snapshot: CreditNoteSnapshotV2;
    correction: EInvoiceCorrection;
    timeZone: string;
  },
): Promise<EInvoicePreparedCandidate> {
  const { tenantId, creditNote, invoice, snapshot, correction } = input;
  const legalEntityId = creditNote.legal_entity_id;
  // A correction follows the supply of the original invoice.
  const structured = await assertEInvoiceIssuanceAllowed(tx, {
    tenantId,
    legalEntityId,
    customer: invoice.customer,
    invoiceId: invoice.id ?? undefined,
    supplyDate: invoice.supply_date_to ?? invoice.date,
    taxMode: invoice.tax_mode,
  });
  if (!structured) return null;
  if (invoice.origin === InvoiceOrigin.COLLECTIVE_COUNTER) {
    throw collectiveEInvoiceUnsupported();
  }
  return buildEInvoiceCandidate(
    {
      tenantId,
      siteId: creditNote.site_id,
      legalEntityId,
      sourceId: creditNote.id,
      draftVersion: creditNote.updatedAt.toISOString(),
      profile: structured.profile,
      snapshot,
      correction,
      facts: await loadCorrectionFacts(
        tx,
        tenantId,
        legalEntityId,
        invoice,
        correction.original,
      ),
    },
    await previewCreditNoteNumber(tx, tenantId, {
      legalEntityId,
      creditDate: creditNote.date,
      timeZone: input.timeZone,
    }),
  );
}

/**
 * A structured credit note freezes the letterhead of its original (AUT-4298, ADR-0054 §6), so the
 * hybrid never takes one from the live brand profile. An unbranded original stays unbranded.
 */
export function withFrozenLetterhead(
  snapshot: CreditNoteSnapshotV2,
  original: IssuedInvoiceSnapshot,
): CreditNoteSnapshotV2 {
  if (!original.branding) return snapshot;
  return {
    ...snapshot,
    template_version: INVOICE_BRANDED_TEMPLATE_VERSION,
    branding: original.branding,
  };
}

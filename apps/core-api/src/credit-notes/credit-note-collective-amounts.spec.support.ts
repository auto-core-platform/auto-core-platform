import { Prisma } from '@prisma/client';
import {
  collectiveTx,
  prepareCollective,
} from '../invoices/collective/collective-invoice.spec.support.js';
import type { CollectiveInvoiceLine } from '../invoices/collective/collective-invoice.types.js';
import type { InvoiceSnapshotV2TaxBucket } from '../invoices/invoice-snapshot-v2.js';
import {
  allocateCreditLineAmounts,
  computeRemainingLineBalances,
  type PriorCreditLine,
} from './credit-note-allocation.js';
import { assertWholeRestCredited } from './credit-note-billing-error.js';
import {
  buildCreditNoteLineSnapshot,
  computeCreditNoteTaxSummary,
  extractOriginalLineSnapshots,
} from './credit-note-snapshot.js';

export const d = (value: string | number) => new Prisma.Decimal(value);

/** Pieces per line of one credit note, or a billing error over the whole rest. */
export type Step = Record<string, number> | 'REST';

/** Credits a collective invoice step by step, as the service does. */
export async function creditStepByStep(
  lines: CollectiveInvoiceLine[],
  steps: Step[],
  country: 'AT' | 'DE',
) {
  const seller =
    country === 'DE' ? { country_iso: 'DE', vat_id: 'DE123456789' } : {};
  const { snapshot } = await prepareCollective({ lines }, collectiveTx(seller));
  const originals = extractOriginalLineSnapshots(snapshot);
  const priorCredits: PriorCreditLine[] = [];
  const buckets: InvoiceSnapshotV2TaxBucket[] = [];
  const grossPerStep: string[] = [];

  for (const step of steps) {
    const remaining = computeRemainingLineBalances(originals, priorCredits);
    const quantities =
      step === 'REST'
        ? [...remaining]
            .filter(([, rest]) => rest.quantity.gt(0) && rest.gross.gt(0))
            .map(([id, rest]) => ({ id, quantity: rest.quantity }))
        : Object.entries(step).map(([id, pieces]) => ({
            id,
            quantity: d(pieces),
          }));
    if (step === 'REST') {
      assertWholeRestCredited(
        true,
        quantities.map(({ id, quantity }) => ({
          originalItemId: id,
          quantity,
        })),
        remaining,
      );
    }
    const credited = quantities.map(({ id, quantity }) => ({
      originalItemId: id,
      ...allocateCreditLineAmounts({
        original: originals.find((line) => line.id === id)!,
        creditQuantity: quantity,
        priorCredits,
      }),
    }));
    const isFullCredit = [...remaining].every(
      ([id, rest]) =>
        rest.quantity.lte(0) ||
        quantities.some(
          (row) => row.id === id && row.quantity.eq(rest.quantity),
        ),
    );
    const summary = computeCreditNoteTaxSummary({
      originalSnapshot: snapshot,
      lineSnapshots: credited.map((line) =>
        buildCreditNoteLineSnapshot({
          ...line,
          originalSnapshotItem: snapshot.items.find(
            (item) => item.id === line.originalItemId,
          )!,
        }),
      ),
      isFullCredit,
      priorCreditTaxBuckets: [...buckets],
    });
    priorCredits.push(...credited);
    buckets.push(...summary.taxBreakdown);
    grossPerStep.push(summary.totalGross.toFixed(2));
  }
  return { snapshot, buckets, grossPerStep };
}

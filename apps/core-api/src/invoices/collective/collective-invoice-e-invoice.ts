import { buildEInvoiceCandidate } from '../../e-invoice/e-invoice-candidate.js';
import { eInvoiceFactsIncomplete } from '../../e-invoice/e-invoice-errors.js';
import {
  type EInvoiceFactSource,
  frozenUnitsOf,
  toEInvoiceFacts,
} from '../../e-invoice/e-invoice-facts.js';
import type { EInvoiceSeller } from '../../e-invoice/e-invoice-issuance.gate.js';
import type { EInvoiceProfile } from '../../finance/einvoice/einvoice-profile.registry.js';
import { isEInvoiceTaxRate } from '../../finance/einvoice/einvoice-standard-invoice.js';
import { hasEInvoiceUnit } from '../../finance/einvoice/einvoice-units.js';
import type { InvoiceSnapshotV3 } from '../invoice-snapshot-v3.js';
import type { CollectiveInvoiceInput } from './collective-invoice.types.js';

/** Stands for the invoice number, which exists only when the invoice is issued. */
const PLACEHOLDER_NUMBER = 'PREVIEW';

/** AUT-4542: the invoice has no draft and no stored lines yet; its units are in the snapshot. */
export const collectiveFactSource = (
  snapshot: InvoiceSnapshotV3,
  customerId: string,
): EInvoiceFactSource => ({
  id: null,
  customer_id: customerId,
  vehicle_sale_id: null,
  global_discount_type: null,
  global_discount_value: null,
  items: [],
  frozenUnits: frozenUnitsOf(snapshot),
  frozenOrderReference: sharedOrderNumber(snapshot),
});

/** AUT-4910: the e-invoice has one order reference, so only a number all delivery notes share is sent. */
function sharedOrderNumber({
  deliveries,
}: InvoiceSnapshotV3): string | undefined {
  const numbers = new Set(
    deliveries.map((delivery) => delivery.customer_order_number),
  );
  return numbers.size === 1 ? [...numbers][0] : undefined;
}

/** Names the first line that cannot be written; nobody finds it among 1,000. */
function assertLinesWritable({ items }: InvoiceSnapshotV3): void {
  items.forEach(({ tax_rate: taxRate, unit }, index) => {
    const lineNumber = String(index + 1);
    if (!isEInvoiceTaxRate(taxRate)) {
      throw eInvoiceFactsIncomplete(
        `Line ${lineNumber}: the VAT rate ${taxRate} % cannot be written as an e-invoice.`,
        { lineNumber, taxRate },
      );
    }
    if (!hasEInvoiceUnit(unit)) {
      throw eInvoiceFactsIncomplete(
        `Line ${lineNumber}: the unit ${unit ?? '(none)'} has no UN/ECE code.`,
        { lineNumber },
      );
    }
  });
}

/**
 * For the preview: refuses what cannot be written as an e-invoice. Local only, without a query and without the
 * validator, because the overview checks up to 100 invoices.
 */
export function assertCollectiveMapping(
  input: CollectiveInvoiceInput,
  snapshot: InvoiceSnapshotV3,
  profile: EInvoiceProfile,
  seller: EInvoiceSeller,
): void {
  assertLinesWritable(snapshot);
  const source = collectiveFactSource(snapshot, input.recipient.id);
  const facts = toEInvoiceFacts(source, {
    seller,
    recipient: seller.eInvoiceRecipients[0] ?? null,
    override: null,
    purchaseOrderReference: source.frozenOrderReference ?? null,
    lineUnits: { ...source.frozenUnits },
  });
  buildEInvoiceCandidate(
    {
      tenantId: input.tenantId,
      siteId: input.siteId,
      legalEntityId: input.legalEntityId,
      sourceId: input.sourceFingerprint,
      draftVersion: input.issueDate.toISOString(),
      profile,
      snapshot,
      facts,
    },
    PLACEHOLDER_NUMBER,
  );
}

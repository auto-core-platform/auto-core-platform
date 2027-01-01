import type { Customer, Prisma } from '@prisma/client';
import { hashCanonicalJson } from '../../invoices/invoice-snapshot-hash.js';
import { buildCustomerSnapshot } from '../../invoices/invoice-snapshot-v2.helpers.js';

interface FingerprintDelivery {
  id: string;
  sales_order?: { payer_order_number?: string | null };
  lines: readonly {
    id: string;
    openQuantity: Prisma.Decimal;
    openNet: Prisma.Decimal;
    tax_rate: Prisma.Decimal;
  }[];
}

function orderNumbersOf(deliveries: readonly FingerprintDelivery[]) {
  const numbers = deliveries.flatMap((delivery) => {
    const number = delivery.sales_order?.payer_order_number;
    return number ? [{ delivery_id: delivery.id, number }] : [];
  });
  return numbers.length > 0 ? { order_numbers: numbers } : {};
}

/**
 * What the user saw in the preview: the billed lines with their amounts and the recipient as the invoice freezes it.
 * 64 lower-case hex characters.
 */
export function collectiveFingerprint(
  scope: { siteId: string; month: string },
  recipient: Customer,
  deliveries: readonly FingerprintDelivery[],
): string {
  return hashCanonicalJson({
    site_id: scope.siteId,
    month: scope.month,
    recipient_id: recipient.id,
    recipient: buildCustomerSnapshot(recipient),
    // AUT-4910: only when present, so a month without numbers keeps its fingerprint.
    ...orderNumbersOf(deliveries),
    lines: deliveries.flatMap((delivery) =>
      delivery.lines.map((line) => ({
        delivery_id: delivery.id,
        delivery_line_id: line.id,
        quantity: line.openQuantity.toFixed(3),
        net: line.openNet.toFixed(2),
        tax_rate: line.tax_rate.toFixed(2),
      })),
    ),
  });
}

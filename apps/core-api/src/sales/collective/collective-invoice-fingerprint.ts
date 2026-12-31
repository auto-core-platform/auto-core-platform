import type { Customer, Prisma } from '@prisma/client';
import { hashCanonicalJson } from '../../invoices/invoice-snapshot-hash.js';
import { buildCustomerSnapshot } from '../../invoices/invoice-snapshot-v2.helpers.js';

interface FingerprintDelivery {
  id: string;
  lines: readonly {
    id: string;
    openQuantity: Prisma.Decimal;
    openNet: Prisma.Decimal;
    tax_rate: Prisma.Decimal;
  }[];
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

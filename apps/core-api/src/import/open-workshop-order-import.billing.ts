import { CostBearer, Prisma } from '@prisma/client';
import {
  applyPayerLaborRate,
  splitLinesByCostBearer,
} from '../invoices/invoice-split.helpers.js';
import type { DraftInvoiceLineItemInput } from '../invoices/invoice-creation.helpers.js';
import type { ImportRowIssue } from './import.types.js';
import type { SplitMember } from './open-workshop-order-import.split.js';
import { OPEN_ORDER_ISSUES } from './open-workshop-order-import.types.js';

const ZERO = new Prisma.Decimal(0);

export type BillableLine = Pick<
  DraftInvoiceLineItemInput,
  'type' | 'quantity' | 'unit_price' | 'package_group_id'
> & { customer_share_pct?: Prisma.Decimal | string | null };

const lineNet = (line: DraftInvoiceLineItemInput) =>
  new Prisma.Decimal(line.quantity)
    .times(line.unit_price ?? 0)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Net amount per cost bearer as invoicing works it out, with the labor rate of the payer when there is one. */
export function billedNet(
  line: BillableLine,
  bearer: CostBearer,
  laborRate: Prisma.Decimal | null,
): Map<CostBearer, Prisma.Decimal> {
  const { groups, internalLines } = splitLinesByCostBearer(
    [{ ...line, description: '', cost_bearer: bearer }],
    { goodwillLaborRate: laborRate },
  );
  const parts = groups.map(({ costBearer, lines }) => ({
    costBearer,
    // Goodwill was priced by the split already.
    lines:
      costBearer === CostBearer.WARRANTY
        ? applyPayerLaborRate(lines, laborRate)
        : lines,
  }));
  return new Map(
    [...parts, { costBearer: CostBearer.INTERNAL, lines: internalLines }].map(
      (part) => [
        part.costBearer,
        part.lines.reduce((sum, item) => sum.plus(lineNet(item)), ZERO),
      ],
    ),
  );
}

export const sumNet = (parts: Map<CostBearer, Prisma.Decimal>) =>
  [...parts.values()].reduce((sum, part) => sum.plus(part), ZERO);

/** Amounts ACP will bill differently from the file although quantity and price are taken over as they are. */
export function billingWarnings(
  line: BillableLine,
  members: SplitMember[],
  laborRate: Prisma.Decimal | null,
): ImportRowIssue[] {
  const bearer = members.length > 1 ? CostBearer.GOODWILL : members[0].bearer;
  const imported = billedNet(line, bearer, null);
  const warnings: ImportRowIssue[] = [];
  const own = imported.get(bearer) ?? ZERO;
  const billed = billedNet(line, bearer, laborRate).get(bearer) ?? ZERO;
  if (!billed.equals(own)) {
    warnings.push({
      code: OPEN_ORDER_ISSUES.LINE_PAYER_RATE,
      message: `Labor is billed at the rate of the payer: ${billed.toFixed(2)} instead of ${own.toFixed(2)}`,
      field: 'unit_price_net',
      params: { imported: own.toFixed(2), billed: billed.toFixed(2) },
    });
  }
  const customer =
    members.length > 1
      ? members.find((member) => member.bearer === CostBearer.CUSTOMER)
      : undefined;
  const share = imported.get(CostBearer.CUSTOMER) ?? ZERO;
  if (customer && !share.equals(customer.row.net_amount)) {
    warnings.push({
      code: OPEN_ORDER_ISSUES.SPLIT_ROUNDING,
      message: `The customer share is billed at ${share.toFixed(2)}, the file says ${customer.row.net_amount}`,
      field: 'net_amount',
      params: { file: customer.row.net_amount, billed: share.toFixed(2) },
    });
  }
  return warnings;
}

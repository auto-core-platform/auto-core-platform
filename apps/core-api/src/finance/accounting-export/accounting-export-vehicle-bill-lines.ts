import {
  Prisma,
  PurchaseInvoiceStatus,
  PurchasePriceChoice,
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
  type VehiclePurchaseTaxBasis,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { complainedNet } from '../../vehicle-stock/bills/vehicle-bill-line.js';
import { billKey } from '../../vehicle-stock/payables/vehicle-payable.helpers.js';

/** AUT-4881: the car a line of a supplier bill names, and what was decided about a higher price. */
export type VehicleLineFacts = {
  vehicle_purchase?: {
    id: string;
    purchase_price: Prisma.Decimal;
    tax_basis: VehiclePurchaseTaxBasis | null;
  } | null;
  price_choice?: PurchasePriceChoice | null;
};

export const VEHICLE_LINE_SELECT = {
  price_choice: true,
  vehicle_purchase: {
    select: { id: true, purchase_price: true, tax_basis: true },
  },
} satisfies Prisma.PurchaseInvoiceLineSelect;

type SplittableLine = VehicleLineFacts & {
  id: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  tax_rate: Prisma.Decimal;
  line_total: Prisma.Decimal;
  cost_type?: unknown;
};

/**
 * Only the received price of a car goes to vehicle stock while the supplier is asked to credit the rest: the
 * complained amount becomes a line of its own on the expense account, where the credit is booked too.
 */
export function splitComplainedVehicleLine<T extends SplittableLine>(
  line: T,
): T[] {
  const purchase = line.vehicle_purchase;
  if (!purchase) return [line];
  // A counter-entry has negative quantities; the split is that of the bill it reverses.
  const sign = line.quantity.isNegative() ? -1 : 1;
  const billed = {
    ...line,
    description: '',
    vehicle_purchase_id: purchase.id,
    price_choice: line.price_choice ?? null,
    quantity: line.quantity.abs(),
    line_total: line.line_total.abs(),
  };
  const net = complainedNet(billed, purchase);
  if (net.isZero()) return [line];
  const gross = billed.line_total.minus(purchase.purchase_price);
  const billedNet = billed.quantity
    .mul(line.unit_price)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return [
    {
      ...line,
      quantity: new Prisma.Decimal(sign),
      unit_price: billedNet.minus(net),
      line_total: purchase.purchase_price.mul(sign),
    },
    {
      ...line,
      id: `${line.id}:complaint`,
      quantity: new Prisma.Decimal(sign),
      unit_price: net,
      line_total: gross.mul(sign),
      vehicle_purchase: null,
      cost_type: null,
    },
  ];
}

type MatchableBill = {
  id: string;
  vendor_invoice_number: string;
  vendor: { id: string };
  lines: readonly VehicleLineFacts[];
  reversals?: readonly { id: string }[];
};

/**
 * Bills with supplier and number of a received car purchase that no line of the bill names. The purchase is left
 * out of the export as booked with the bill, so the car would only be an expense.
 */
export async function findBillsWithUnlinkedVehicle(
  prisma: PrismaService,
  tenantId: string,
  bills: readonly MatchableBill[],
): Promise<Set<string>> {
  // A bill with a counter-entry cancels out, and the purchase is exported itself.
  const open = bills.filter((bill) => !bill.reversals?.length);
  if (open.length === 0) return new Set();
  const purchases = await prisma.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      // Every company counts: the purchase is left out of the export of its own one.
      site: { tenant_id: tenantId },
      vendor_id: { in: [...new Set(open.map((bill) => bill.vendor.id))] },
      status: VehiclePurchaseStatus.RECEIVED,
      acquisition_kind: VehicleAcquisitionKind.DIRECT,
      payable_due_date: { not: null },
      payable_cancelled_at: null,
      export_booked_at: null,
      seller_invoice_number: { not: null },
      supplier_bill: { is: null },
      payments: { none: { cancelled_at: null } },
    },
    select: { id: true, vendor_id: true, seller_invoice_number: true },
  });
  const idsByKey = new Map<string, string[]>();
  for (const purchase of purchases) {
    if (!purchase.vendor_id || !purchase.seller_invoice_number) continue;
    const key = billKey(purchase.vendor_id, purchase.seller_invoice_number);
    idsByKey.set(key, [...(idsByKey.get(key) ?? []), purchase.id]);
  }
  return new Set(
    open
      .filter((bill) => {
        const linked = new Set(
          bill.lines.map((line) => line.vehicle_purchase?.id),
        );
        const matching =
          idsByKey.get(billKey(bill.vendor.id, bill.vendor_invoice_number)) ??
          [];
        return matching.some((id) => !linked.has(id));
      })
      .map((bill) => bill.id),
  );
}

/** Counter-entries of a bill that count. */
export const ACTIVE_REVERSAL_SELECT = {
  where: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
  select: { id: true },
} satisfies Prisma.PurchaseInvoice$reversalsArgs;

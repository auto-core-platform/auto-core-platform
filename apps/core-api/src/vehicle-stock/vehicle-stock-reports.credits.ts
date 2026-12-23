import {
  CreditNoteStatus,
  Prisma,
  type VehicleInventoryRole,
} from '@prisma/client';
import { calculateGrossMargin } from './vehicle-stock-reports.math.js';

/** AUT-3607: what the margin report needs of a credit note dated in the period. */
export function marginCreditNoteSelect(tenantId: string) {
  return {
    id: true,
    credit_number: true,
    date: true,
    total_net: true,
    finalized_at: true,
    reversal_number: true,
    reversal_date: true,
    original_invoice: {
      select: {
        id: true,
        invoice_number: true,
        total_net: true,
        total_gross: true,
        tax_mode: true,
        credit_notes: {
          where: {
            tenant_id: tenantId,
            status: {
              in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
            },
          },
          orderBy: [{ finalized_at: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            total_net: true,
            total_gross: true,
            reversed_at: true,
          },
        },
        vehicle_sale: {
          select: {
            id: true,
            sale_number: true,
            vehicle_id: true,
            site_id: true,
            seller_employee_id: true,
            inventory_role_snapshot: true,
            cost_basis_snapshot: true,
            days_to_sell_snapshot: true,
            vehicle: {
              select: { id: true, make: true, model: true, year: true },
            },
            customer: {
              select: {
                company_name: true,
                first_name: true,
                last_name: true,
              },
            },
            seller_employee: { select: { name: true } },
          },
        },
      },
    },
  } satisfies Prisma.CreditNoteSelect;
}

export type MarginCreditNote = Prisma.CreditNoteGetPayload<{
  select: ReturnType<typeof marginCreditNoteSelect>;
}>;

/** A credit note as a minus entry: every figure is signed and adds to the sales of the period. */
export type MarginCreditEntry = ReturnType<typeof toCreditEntry>;

/**
 * The revenue a note takes back, and whether it completes the full credit (compared in gross
 * amounts). The completing note takes back exactly what earlier notes left of the invoice net,
 * the cost basis and the sale count, so sale and credits add up to zero; on a margin-scheme
 * invoice the note's own net is the gross amount. Notes finalized later never change earlier ones.
 */
function creditEffect(note: MarginCreditNote) {
  const invoice = note.original_invoice;
  let gross = new Prisma.Decimal(0);
  let net = new Prisma.Decimal(0);
  // A note reversed before this one was issued no longer counted then (AUT-2954).
  const counted = invoice.credit_notes.filter(
    (other) =>
      other.id === note.id ||
      !other.reversed_at ||
      !note.finalized_at ||
      other.reversed_at > note.finalized_at,
  );
  for (const other of counted) {
    if (other.id === note.id) {
      const reverses =
        gross.lt(invoice.total_gross) &&
        gross.add(other.total_gross).gte(invoice.total_gross);
      return {
        reverses,
        revenue: reverses ? invoice.total_net.sub(net) : note.total_net,
      };
    }
    gross = gross.add(other.total_gross);
    net = net.add(other.total_net);
  }
  return { reverses: false, revenue: note.total_net };
}

export function toCreditEntry(note: MarginCreditNote) {
  const sale = note.original_invoice.vehicle_sale!;
  const { reverses, revenue } = creditEffect(note);
  const zero = new Prisma.Decimal(0);
  const cost = sale.cost_basis_snapshot;
  const days = reverses ? sale.days_to_sell_snapshot : null;
  return {
    id: note.id,
    reversal: false,
    note,
    sale,
    net: revenue.neg(),
    cost: cost && (reverses ? cost.neg() : zero),
    count: reverses ? -1 : 0,
    days: days === null ? 0 : -days,
    daysCount: days === null ? 0 : -1,
  };
}

/** AUT-2954: the "Storno der Gutschrift" as the plus entry that undoes the note's minus entry. */
export function toReversalEntry(note: MarginCreditNote) {
  const entry = toCreditEntry(note);
  return {
    ...entry,
    id: `${note.id}:reversal`,
    reversal: true,
    note: {
      ...note,
      date: note.reversal_date!,
      credit_number: note.reversal_number,
    },
    net: entry.net.neg(),
    cost: entry.cost && entry.cost.neg(),
    count: -entry.count,
    days: -entry.days,
    daysCount: -entry.daysCount,
  };
}

/** Signed sums of the credit entries; `role` narrows to one role snapshot (null = unknown). */
export function sumCreditEntries(
  entries: readonly MarginCreditEntry[],
  role?: VehicleInventoryRole | null,
) {
  const totals = {
    count: 0,
    known: 0,
    net: new Prisma.Decimal(0),
    netKnown: new Prisma.Decimal(0),
    cost: new Prisma.Decimal(0),
    days: 0,
    daysCount: 0,
  };
  for (const entry of entries) {
    if (role !== undefined && entry.sale.inventory_role_snapshot !== role) {
      continue;
    }
    totals.count += entry.count;
    totals.net = totals.net.add(entry.net);
    totals.days += entry.days;
    totals.daysCount += entry.daysCount;
    if (entry.cost) {
      totals.known += entry.count;
      totals.netKnown = totals.netKnown.add(entry.net);
      totals.cost = totals.cost.add(entry.cost);
    }
  }
  return totals;
}

export function creditEntryMargin(
  entry: MarginCreditEntry,
): Prisma.Decimal | null {
  return entry.cost && calculateGrossMargin(entry.net, entry.cost);
}

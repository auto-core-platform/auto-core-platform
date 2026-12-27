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
    status: true,
    credit_number: true,
    date: true,
    total_net: true,
    non_revenue_total: true,
    finalized_at: true,
    reversal_number: true,
    reversal_date: true,
    snapshot: true,
    original_invoice: {
      select: {
        id: true,
        invoice_number: true,
        total_net: true,
        non_revenue_total: true,
        total_gross: true,
        tax_mode: true,
        legal_entity_id: true,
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
            non_revenue_total: true,
            total_gross: true,
            reversed_at: true,
            snapshot: true,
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

/**
 * A credit note as a minus entry: every figure is signed and adds to the sales of the period. A supplier
 * bill entered after the sale (AUT-4605) is an entry too: no revenue, only cost.
 */
export type MarginCreditEntry = Omit<
  ReturnType<typeof toCreditEntry>,
  'note'
> & {
  note: Pick<MarginCreditNote, 'id' | 'credit_number' | 'date'> & {
    original_invoice: Pick<
      MarginCreditNote['original_invoice'],
      'id' | 'invoice_number' | 'tax_mode' | 'legal_entity_id'
    >;
  };
  billCorrection?: boolean;
  /** AUT-3589: a cost or credit booked after the sale. */
  lateCost?: boolean;
};

/** A document's net without money that is not revenue (AUT-4550). */
export function revenueNet(document: {
  total_net: Prisma.Decimal;
  non_revenue_total?: Prisma.Decimal | null;
}): Prisma.Decimal {
  return document.total_net.sub(document.non_revenue_total ?? 0);
}

/**
 * Net revenue of one note. On a margin-scheme invoice the note's `total_net` is the gross amount, so the
 * margin VAT it takes back (AUT-2947, frozen in its snapshot) comes off.
 */
function noteRevenue(
  note: {
    total_net: Prisma.Decimal;
    non_revenue_total?: Prisma.Decimal | null;
    snapshot: Prisma.JsonValue;
  },
  marginTaxed: boolean,
): Prisma.Decimal {
  if (!marginTaxed) return revenueNet(note);
  const snapshot = note.snapshot as {
    margin?: { margin_tax?: string };
  } | null;
  return note.total_net.sub(snapshot?.margin?.margin_tax ?? 0);
}

/**
 * The revenue a note takes back, and whether it completes the full credit (compared in gross
 * amounts). The completing note takes back exactly what earlier notes left of the invoice net,
 * the cost basis and the sale count, so sale and credits add up to zero. Notes finalized later
 * never change earlier ones.
 */
function creditEffect(note: MarginCreditNote) {
  const invoice = note.original_invoice;
  const marginTaxed = invoice.tax_mode === 'MARGIN_SCHEME';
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
        revenue: reverses
          ? revenueNet(invoice).sub(net)
          : noteRevenue(note, marginTaxed),
      };
    }
    gross = gross.add(other.total_gross);
    net = net.add(noteRevenue(other, marginTaxed));
  }
  return { reverses: false, revenue: noteRevenue(note, marginTaxed) };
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

export function billCorrectionSelect(tenantId: string) {
  const creditSale =
    marginCreditNoteSelect(tenantId).original_invoice.select.vehicle_sale;
  return {
    id: true,
    amount: true,
    cost_category: true,
    posting_date: true,
    vehicle_sale: {
      select: {
        ...creditSale.select,
        invoice: {
          select: {
            id: true,
            invoice_number: true,
            tax_mode: true,
            legal_entity_id: true,
          },
        },
      },
    },
  } satisfies Prisma.VehicleLedgerEntrySelect;
}

/** AUT-4605: the difference of the bill lowers (or raises) the result of the sale in its own month. */
export function toBillCorrectionEntry(
  row: Prisma.VehicleLedgerEntryGetPayload<{
    select: ReturnType<typeof billCorrectionSelect>;
  }>,
): MarginCreditEntry {
  const sale = row.vehicle_sale!;
  return {
    id: row.id,
    reversal: false,
    billCorrection: !row.cost_category,
    lateCost: Boolean(row.cost_category),
    note: {
      id: row.id,
      credit_number: '',
      date: row.posting_date,
      original_invoice: sale.invoice!,
    },
    sale,
    net: new Prisma.Decimal(0),
    cost: row.amount,
    count: 0,
    days: 0,
    daysCount: 0,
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

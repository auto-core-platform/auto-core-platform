/** Selects of the workshop KPI report and its credit notes, including their reversals (AUT-2954). */
import { CreditNoteStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

export const invoiceItemSelect = {
  id: true,
  workshop_task_line_item_id: true,
  is_shop_supplies: true,
  quantity: true,
  unit_price: true,
  line_total: true,
} satisfies Prisma.InvoiceItemSelect;

export function workshopOrderSelect(tenantId: string) {
  return {
    select: {
      id: true,
      order_number: true,
      mechanic_id: true,
      tasks: {
        where: { tenant_id: tenantId },
        select: {
          mechanic_id: true,
          cost_bearer: true,
          labor_entries: {
            where: { tenant_id: tenantId, ended_at: { not: null } },
            select: { employee_id: true, started_at: true, ended_at: true },
          },
          line_items: {
            where: { tenant_id: tenantId },
            select: {
              id: true,
              type: true,
              quantity: true,
              is_fixed_price: true,
              standard_aw: true,
              cost_bearer: true,
              customer_share_pct: true,
            },
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderDefaultArgs;
}

function kpiCreditNoteSelect(tenantId: string) {
  return {
    id: true,
    status: true,
    date: true,
    reversal_date: true,
    total_net: true,
    original_invoice: {
      select: {
        id: true,
        total_net: true,
        workshop_order: workshopOrderSelect(tenantId),
        items: {
          where: { tenant_id: tenantId },
          select: invoiceItemSelect,
        },
      },
    },
    items: {
      where: { tenant_id: tenantId },
      select: {
        original_invoice_item_id: true,
        quantity: true,
        snapshot: true,
      },
    },
  } satisfies Prisma.CreditNoteSelect;
}

type KpiCreditNote = Prisma.CreditNoteGetPayload<{
  select: ReturnType<typeof kpiCreditNoteSelect>;
}>;

/**
 * Credit notes of workshop invoices dated in the range, plus for every "Storno der Gutschrift" dated
 * in it (AUT-2954) the reversed note again with all amounts negated, on the reversal's day.
 */
export async function loadKpiCreditNotes(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  days: { gte: Date; lt: Date },
): Promise<KpiCreditNote[]> {
  const load = (dated: Prisma.CreditNoteWhereInput) =>
    prisma.creditNote.findMany({
      where: {
        ...dated,
        tenant_id: tenantId,
        site_id: siteId,
        original_invoice: {
          is: {
            tenant_id: tenantId,
            site_id: siteId,
            workshop_order_id: { not: null },
            workshop_order: {
              is: { tenant_id: tenantId, site_id: siteId },
            },
          },
        },
      },
      select: kpiCreditNoteSelect(tenantId),
    });
  const [credits, reversals] = await Promise.all([
    load({
      status: {
        in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
      },
      date: days,
    }),
    load({ status: CreditNoteStatus.REVERSED, reversal_date: days }),
  ]);
  return [...credits, ...reversals.map(negateKpiCreditNote)];
}

function negateKpiCreditNote(credit: KpiCreditNote): KpiCreditNote {
  return {
    ...credit,
    date: credit.reversal_date!,
    total_net: credit.total_net.neg(),
    items: credit.items.map((item) => {
      const snapshot = item.snapshot as { net?: string | number } | null;
      return {
        ...item,
        quantity: item.quantity.neg(),
        snapshot: {
          net: new Prisma.Decimal(snapshot?.net ?? 0).neg().toFixed(2),
        },
      };
    }),
  };
}

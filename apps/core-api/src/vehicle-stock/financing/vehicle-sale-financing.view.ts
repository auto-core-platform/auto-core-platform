import { Prisma, VehicleSaleStatus } from '@prisma/client';
import { invoiceBalanceSelect } from '../../finance/receivables/invoice-balance.js';
import {
  approvalExpiresBeforeHandover,
  bankOpenAmount,
  splitOpenAmount,
} from './vehicle-sale-financing.rules.js';

type ViewSale = {
  id: string;
  status: VehicleSaleStatus;
  handed_over_at: Date | null;
  invoice: { id: string } | null;
  financing:
    | (Prisma.VehicleSaleFinancingGetPayload<{ include: { driver: true } }> & {
        driver: unknown;
      })
    | null;
};

/**
 * What the car still costs before the invoice: the price less the trade-in and the deposit of the customer.
 * `settled` is null while the loan on the trade-in has no amount (AUT-4791).
 */
type DraftDue = { total: Prisma.Decimal; settled: Prisma.Decimal | null };

async function openAmounts(
  db: Pick<Prisma.TransactionClient, 'invoice'>,
  tenantId: string,
  sale: ViewSale & { financing: NonNullable<ViewSale['financing']> },
  due: DraftDue,
): Promise<{
  customerOpen: Prisma.Decimal | null;
  bankOpen: Prisma.Decimal | null;
}> {
  if (sale.status === VehicleSaleStatus.INVOICED && sale.invoice) {
    const select = invoiceBalanceSelect(tenantId);
    const invoice = await db.invoice.findFirst({
      where: { id: sale.invoice.id, tenant_id: tenantId },
      select: {
        ...select,
        payments: {
          ...select.payments,
          select: { ...select.payments.select, from_financer: true },
        },
      },
    });
    if (invoice) {
      const open = splitOpenAmount(sale.financing, invoice);
      // The bank's part of the invoice stays payable; the customer's rest still changes with the loan.
      return due.settled ? open : { ...open, customerOpen: null };
    }
  }
  if (!due.settled) return { customerOpen: null, bankOpen: null };
  const outstanding = Prisma.Decimal.max(0, due.total.minus(due.settled));
  const bankOpen = bankOpenAmount(sale.financing, outstanding);
  return { customerOpen: outstanding.minus(bankOpen), bankOpen };
}

/** The financing of a sale as the sale page reads it; null for a sale paid with own money. */
export async function loadFinancingView(
  db: Pick<Prisma.TransactionClient, 'invoice'>,
  tenantId: string,
  sale: ViewSale,
  due: DraftDue,
) {
  const { financing } = sale;
  if (!financing) return null;
  const open = await openAmounts(db, tenantId, { ...sale, financing }, due);
  return {
    kind: financing.kind,
    state: financing.state,
    bank_name: financing.bank_name,
    financed_amount: financing.financed_amount,
    driver_customer_id: financing.driver_customer_id,
    driver: financing.driver,
    contract_number: financing.contract_number,
    approval_valid_until: financing.approval_valid_until,
    contract_ends_on: financing.contract_ends_on,
    planned_handover_on: financing.planned_handover_on,
    customer_open: open.customerOpen?.toFixed(2) ?? null,
    bank_open: open.bankOpen?.toFixed(2) ?? null,
    approval_expires_before_handover: approvalExpiresBeforeHandover({
      handed_over_at: sale.handed_over_at,
      financing,
    }),
  };
}

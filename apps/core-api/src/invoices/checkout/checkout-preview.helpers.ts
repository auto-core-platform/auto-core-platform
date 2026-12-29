import { InvoiceStatus, Prisma, RksvMode } from '@prisma/client';
import type { RegisterPaymentOptionsService } from '../../cash-register/payment/register-payment-options.service.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { usesCashRegister } from '../../settlement/settlement-register-gate.js';
import { openDownPaymentWhere } from '../down-payment-settlement.js';
import type { CheckoutPaymentWay } from './checkout.dto.js';

const ZERO = new Prisma.Decimal(0);

export const sumAmounts = (values: Prisma.Decimal[]) =>
  values.reduce((total, value) => total.add(value), ZERO);

export function payerName(payer: {
  company_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  return (
    payer.company_name ||
    [payer.first_name, payer.last_name].filter(Boolean).join(' ')
  );
}

/** What "Kassieren" reads of the invoice that already exists. */
export function checkoutInvoiceSelect(tenantId: string) {
  return {
    id: true,
    invoice_number: true,
    status: true,
    customer: true,
    ...invoiceBalanceSelect(tenantId),
    settled_down_payments: {
      select: { invoice: { select: { total_gross: true } } },
    },
  } satisfies Prisma.InvoiceSelect;
}

type CheckoutInvoice = Prisma.InvoiceGetPayload<{
  select: ReturnType<typeof checkoutInvoiceSelect>;
}>;

/** An issued invoice already deducted its down payments; only what is still open is taken. */
export function issuedMoney(invoice: CheckoutInvoice) {
  const downPayments = sumAmounts(
    invoice.settled_down_payments.map((row) => row.invoice.total_gross),
  );
  return {
    gross: invoice.total_gross.add(downPayments),
    downPayments,
    amountToPay:
      invoice.status === InvoiceStatus.CANCELLED
        ? ZERO
        : computeInvoiceBalance(invoice).outstanding,
  };
}

/** Before issue: the invoice total less the down payments that issuing deducts. */
export async function upcomingAmounts(
  db: Pick<PrismaService, 'invoiceDownPayment'>,
  params: {
    tenantId: string;
    source: Parameters<typeof openDownPaymentWhere>[1];
    payerId: string;
    gross: Prisma.Decimal.Value;
  },
) {
  const open = await db.invoiceDownPayment.findMany({
    where: openDownPaymentWhere(params.tenantId, params.source),
    select: {
      invoice: {
        select: { status: true, total_gross: true, customer_id: true },
      },
    },
  });
  const downPayments = sumAmounts(open.map((row) => row.invoice.total_gross));
  const gross = new Prisma.Decimal(params.gross);
  const rest = gross.sub(downPayments);
  const unpaid = open.some(
    ({ invoice }) =>
      invoice.status !== InvoiceStatus.PAID ||
      invoice.customer_id !== params.payerId,
  );
  const blocker = unpaid
    ? ('DOWN_PAYMENT_UNPAID' as const)
    : rest.isNegative()
      ? ('DOWN_PAYMENT_EXCEEDS_TOTAL' as const)
      : null;
  return {
    gross,
    downPayments,
    amountToPay: Prisma.Decimal.max(rest, ZERO),
    blocker,
  };
}

/** How the company of the site takes cash and card; null: not in ACP. */
export async function checkoutPaymentWay(
  db: Pick<PrismaService, 'cashRegister'>,
  scope: { tenantId: string; siteId: string; mode: RksvMode },
): Promise<CheckoutPaymentWay | null> {
  if (await usesCashRegister(db, scope)) return 'REGISTER';
  if (scope.mode === RksvMode.REQUIRED_EXTERNAL_KASSE) return 'EXTERNAL_KASSE';
  return scope.mode === RksvMode.REQUIRED_ACP_RKSV ? 'SIGNED' : null;
}

/** Only a company with an ACP register needs one this person may take money at. */
export async function checkoutRegisters(
  options: RegisterPaymentOptionsService,
  tenantId: string,
  siteId: string,
  way: CheckoutPaymentWay | null,
) {
  if (way !== 'REGISTER') return { registers: [], blocker: null };
  const registers = await options.registers(tenantId, siteId);
  return {
    registers,
    blocker: registers.length ? null : ('NO_REGISTER' as const),
  };
}

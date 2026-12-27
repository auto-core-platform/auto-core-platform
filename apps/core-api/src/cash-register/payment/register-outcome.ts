/**
 * What happens to the invoice money once a movement reached its final state (AUT-4489); used by the
 * German and the Austrian signing alike.
 */
import {
  InvoiceStatus,
  PaymentStatus,
  type Prisma,
  type CashMovement,
} from '@prisma/client';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';
import { resolveReversalDay } from '../../finance/reversal-day.js';
import { SETTLEABLE_INVOICE_STATUSES } from '../../settlement/settlement.constants.js';

type Tx = Prisma.TransactionClient;

type Movement = Pick<
  CashMovement,
  'id' | 'tenant_id' | 'corrects_movement_id' | 'reason'
>;

/** A correction reverses the original payments; everything else settles its own. */
export async function applyMovementMoney(tx: Tx, movement: Movement) {
  if (movement.corrects_movement_id) {
    await reverseOriginal(tx, movement);
  } else {
    await settle(tx, movement);
  }
}

async function settle(tx: Tx, movement: Movement) {
  const scope = {
    tenant_id: movement.tenant_id,
    cash_movement_id: movement.id,
    status: PaymentStatus.PENDING,
  };
  const payments = await tx.payment.findMany({
    where: scope,
    select: { invoice_id: true },
  });
  await tx.payment.updateMany({
    where: scope,
    data: { status: PaymentStatus.SETTLED },
  });
  for (const invoiceId of new Set(payments.map((row) => row.invoice_id))) {
    const invoice = await tx.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: movement.tenant_id },
      select: invoiceBalanceSelect(movement.tenant_id),
    });
    if (computeInvoiceBalance(invoice).outstanding.gt(0)) continue;
    // Never fails: the money is taken, whatever happened to the invoice meanwhile.
    await tx.invoice.updateMany({
      where: {
        id: invoiceId,
        tenant_id: movement.tenant_id,
        status: { in: [...SETTLEABLE_INVOICE_STATUSES] },
      },
      data: { status: InvoiceStatus.PAID },
    });
  }
}

/** The invoices are open again only now, with the correction in its final state. */
async function reverseOriginal(tx: Tx, movement: Movement) {
  const scope = {
    tenant_id: movement.tenant_id,
    cash_movement_id: movement.corrects_movement_id,
    status: PaymentStatus.SETTLED,
  };
  const payments = await tx.payment.findMany({
    where: scope,
    select: { invoice_id: true, bank_reopen_status: true, amount: true },
  });
  await tx.payment.updateMany({
    where: scope,
    data: {
      status: PaymentStatus.REVERSED,
      reversed_at: new Date(),
      reversed_on: resolveReversalDay(undefined, []),
      reversal_reason: movement.reason,
    },
  });
  // A reversed refund gives the credit back; the invoice stays as it is.
  for (const payment of payments.filter((row) => row.amount.gt(0))) {
    // AUT-4491: a corrected payment kind may already have paid the invoice again.
    const invoice = await tx.invoice.findFirstOrThrow({
      where: { id: payment.invoice_id, tenant_id: movement.tenant_id },
      select: invoiceBalanceSelect(movement.tenant_id),
    });
    if (computeInvoiceBalance(invoice).outstanding.isZero()) continue;
    await tx.invoice.updateMany({
      where: {
        id: payment.invoice_id,
        tenant_id: movement.tenant_id,
        status: InvoiceStatus.PAID,
      },
      data: { status: payment.bank_reopen_status ?? InvoiceStatus.ISSUED },
    });
  }
}

import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  VehicleDepositStatus,
  type VehicleDeposit,
} from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { depositMethodRequired, findHeldDeposit } from './vehicle-deposit.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';

export type SaleDepositCredit = VehicleDeposit & { method: PaymentMethod };

/**
 * AUT-4444: the deposit the buyer paid on the reservation, ready to be credited to the sale invoice. A deposit
 * of unknown payment type (taken before this was recorded) stops the sale until the type is entered.
 */
export async function loadSaleDeposit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  sale: {
    vehicle_id: string;
    customer_id: string;
    financing?: { driver_customer_id: string | null } | null;
  },
): Promise<SaleDepositCredit | null> {
  const held = await findHeldDeposit(tx, tenantId, sale.vehicle_id);
  // On a leasing sale the deposit is the driver's: it settles the customer's part.
  if (!held || held.customer_id !== privatePartyId(sale)) return null;
  if (!held.method) throw depositMethodRequired();
  return { ...held, method: held.method };
}

/** The line printed on the invoice; the total stays, only the amount still to pay drops. */
export function depositPaidLine(deposit: SaleDepositCredit) {
  return { amount: deposit.amount, receivedOn: deposit.received_on };
}

/** The money keeps its own date and type; an external cash register settled cash and card. */
function moneyDates(deposit: SaleDepositCredit) {
  if (deposit.method === PaymentMethod.BANK_TRANSFER) {
    return {
      status: PaymentStatus.SETTLED,
      transfer_date: deposit.received_on,
    };
  }
  return {
    status: PaymentStatus.SETTLED_EXTERNAL,
    external_receipt_date: deposit.received_on,
    external_receipt_number: deposit.receipt_number,
  };
}

/** Books the deposit as a settled part payment of the sale invoice and marks the deposit as credited. */
async function creditDeposit(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoiceId: string;
    ownership: { siteId: string; legalEntityId: string };
    deposit: SaleDepositCredit;
  },
): Promise<void> {
  const { deposit } = input;
  const key = `reservation-deposit:${deposit.id}`;
  const payment = await tx.payment.create({
    data: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      site_id: input.ownership.siteId,
      legal_entity_id: input.ownership.legalEntityId,
      recorded_by_user_id: deposit.received_by_user_id,
      method: deposit.method,
      amount: deposit.amount,
      currency: 'EUR',
      idempotency_key: key,
      request_hash: key,
      // A reversal of this payment reopens the invoice to the status it had.
      bank_reopen_status: InvoiceStatus.FINALIZED,
      ...moneyDates(deposit),
    },
    select: { id: true },
  });
  const marked = await tx.vehicleDeposit.updateMany({
    where: {
      id: deposit.id,
      tenant_id: input.tenantId,
      status: VehicleDepositStatus.HELD,
    },
    data: {
      status: VehicleDepositStatus.APPLIED,
      resolved_at: new Date(),
      invoice_id: input.invoiceId,
      payment_id: payment.id,
    },
  });
  if (marked.count !== 1) {
    throw new ConflictException({
      code: 'VEHICLE_DEPOSIT_CHANGED',
      message: 'The deposit changed in the meantime',
    });
  }
}

/**
 * After the part payments of a sale invoice: credits the reservation deposit and marks the invoice PAID when
 * nothing is left. Returns the invoice status afterwards.
 */
export async function settleSalePartPayments(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoice: { id: string; status: InvoiceStatus };
    ownership: { siteId: string; legalEntityId: string };
    deposit: SaleDepositCredit | null;
    /** Anything besides the deposit that lowers the amount due: trade-in or down payments. */
    hasPartPayment: boolean;
    /** Total less the trade-in value. */
    amountDue: Prisma.Decimal;
  },
): Promise<InvoiceStatus> {
  const { tenantId, deposit, amountDue } = input;
  const invoiceId = input.invoice.id;
  if (!deposit && !input.hasPartPayment) return input.invoice.status;
  if (deposit) {
    await creditDeposit(tx, {
      tenantId,
      invoiceId,
      ownership: input.ownership,
      deposit,
    });
  }
  return markPaidWhenCovered(tx, {
    tenantId,
    invoiceId,
    amountDue: deposit ? amountDue.sub(deposit.amount) : amountDue,
  });
}

/** With nothing left to pay the invoice is PAID. */
async function markPaidWhenCovered(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; invoiceId: string; amountDue: Prisma.Decimal },
): Promise<InvoiceStatus> {
  if (input.amountDue.gt(0)) return InvoiceStatus.FINALIZED;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: input.invoiceId,
    tenantId: input.tenantId,
    from: InvoiceStatus.FINALIZED,
    to: InvoiceStatus.PAID,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
  return InvoiceStatus.PAID;
}

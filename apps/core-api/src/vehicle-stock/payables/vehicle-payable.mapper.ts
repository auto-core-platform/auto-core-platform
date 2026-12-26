import { VehicleSaleStatus } from '@prisma/client';
import { payableAmount } from '../bills/vehicle-purchase-bill.helpers.js';
import { splitLoan } from '../loan/vehicle-loan.split.js';
import { summarizePayable } from './vehicle-payable.helpers.js';
import type { PayablePurchase } from './vehicle-payable.queries.js';

function sellerName(purchase: PayablePurchase): string {
  if (purchase.vendor) return purchase.vendor.name;
  const customer = purchase.customer;
  if (!customer) return '';
  return (
    customer.company_name ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  );
}

export function toPayableRow(
  purchase: PayablePurchase,
  bookedAsBill: boolean,
  now: Date,
) {
  const summary = summarizePayable(purchase, bookedAsBill, now);
  const sale = purchase.trade_in_sales.find(
    (candidate) => candidate.status !== VehicleSaleStatus.CANCELLED,
  );
  return {
    id: purchase.id,
    purchase_number: purchase.purchase_number,
    seller_name: sellerName(purchase),
    seller_type: purchase.seller_type,
    amount: summary.owed.toFixed(2),
    paid_amount: summary.paid.toFixed(2),
    open_amount: summary.open.toFixed(2),
    seller_open_amount: summary.sellerOpen.toFixed(2),
    refund_amount: summary.refundDue.toFixed(2),
    due_date: purchase.payable_due_date.toISOString().slice(0, 10),
    status: summary.status,
    is_overdue: summary.isOverdue,
    sale_number: sale?.sale_number ?? null,
    has_contract: Boolean(purchase.contract_storage_key),
  };
}

export function toPayablePayments(purchase: PayablePurchase) {
  return purchase.payments.map((payment) => ({
    id: payment.id,
    paid_at: payment.paid_at.toISOString().slice(0, 10),
    method: payment.method,
    amount: payment.amount.toFixed(2),
    receipt_number: payment.receipt_number,
    invoice_number: payment.invoice_payment?.invoice.invoice_number ?? null,
    note: payment.note,
    to_bank: payment.to_bank,
    cancelled: Boolean(payment.cancelled_at),
    cancel_reason: payment.cancel_reason,
  }));
}

const isoDay = (date: Date | null | undefined) =>
  date?.toISOString().slice(0, 10) ?? null;

/**
 * The open financing of the car: how the debt splits between bank and seller (AUT-4509, AUT-4601).
 * A declared loan is shown even while bank or amount are still missing.
 */
export function toPayableLoan(purchase: PayablePurchase) {
  const split = splitLoan(
    payableAmount(purchase.purchase_price, purchase.supplier_bill),
    purchase,
  );
  if (!split) return null;
  const { loan } = purchase;
  const bankPayment = purchase.payments.find(
    (payment) => payment.to_bank && !payment.cancelled_at,
  );
  return {
    recorded: Boolean(loan),
    bank: loan?.bank ?? purchase.loan_bank,
    contract_number: loan?.contract_number ?? null,
    valid_until: isoDay(loan?.valid_until),
    amount: split.bankAmount?.toFixed(2) ?? null,
    customer_share: split.customerShare.toFixed(2),
    customer_owes: split.customerOwes.toFixed(2),
    bank_paid_on: isoDay(bankPayment?.paid_at),
    papers_received_on: isoDay(loan?.papers_received_on),
  };
}

export function toPayableContract(
  purchase: Pick<
    PayablePurchase,
    | 'contract_filename'
    | 'contract_content_type'
    | 'contract_size_bytes'
    | 'contract_uploaded_at'
  >,
) {
  const {
    contract_filename: filename,
    contract_content_type: contentType,
    contract_size_bytes: sizeBytes,
    contract_uploaded_at: uploadedAt,
  } = purchase;
  return filename && contentType && sizeBytes != null && uploadedAt
    ? { filename, contentType, sizeBytes, uploadedAt }
    : null;
}

/** AUT-4605: the entered supplier bill with what accounting still has to look at. */
export function toPayableBill(purchase: PayablePurchase) {
  const bill = purchase.supplier_bill;
  if (!bill) return null;
  const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
  return {
    invoice_number: bill.invoice_number,
    invoice_date: day(bill.invoice_date)!,
    gross: bill.net.plus(bill.vat).toFixed(2),
    difference: bill.difference.toFixed(2),
    decision: bill.decision,
    booking_date: day(bill.booking_date),
    tax_check_required: bill.tax_check_required,
  };
}

import {
  CreditNoteStatus,
  InvoiceWriteOffReason,
  Prisma,
  type Payment,
} from '@prisma/client';
import { BAD_DEBT_LEDGER_REASONS } from '../receivables/invoice-balance.js';
import { computeRecoveryTax } from './bad-debt-tax.js';
import { standingTaxLines, type WriteOffTaxLine } from './write-off-tax.js';

/** VAT lines of the standing write-offs of an invoice, of the given reasons or all of them. */
export async function loadStandingTaxLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  reasons?: readonly InvoiceWriteOffReason[],
): Promise<WriteOffTaxLine[]> {
  const rows = await tx.invoiceWriteOff.findMany({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      reversed_on: null,
      ...(reasons ? { reason: { in: [...reasons] } } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { tax_lines: true },
  });
  return standingTaxLines(rows);
}

/**
 * AUT-4237: money came in on a written-off receivable. The VAT arises again on the day of the payment; the
 * negative row lowers what is written off and belongs to the payment, so its reversal takes it back.
 */
export async function recordBadDebtRecovery(
  tx: Prisma.TransactionClient,
  input: { payment: Payment; amount: Prisma.Decimal; bookedOn: Date },
): Promise<void> {
  const { payment, amount, bookedOn } = input;
  const standing = await loadStandingTaxLines(
    tx,
    payment.tenant_id,
    payment.invoice_id,
    BAD_DEBT_LEDGER_REASONS,
  );
  const recovery = computeRecoveryTax(amount, standing);
  await tx.invoiceWriteOff.create({
    data: {
      tenant_id: payment.tenant_id,
      invoice_id: payment.invoice_id,
      payment_id: payment.id,
      site_id: payment.site_id,
      legal_entity_id: payment.legal_entity_id,
      reason: InvoiceWriteOffReason.RECOVERY,
      amount: amount.negated(),
      net: recovery.net,
      tax: recovery.tax,
      tax_lines: recovery.lines,
      booked_on: bookedOn,
      created_by_user_id: payment.recorded_by_user_id,
    },
  });
}

/** AUT-4237: a margin recovery freezes its VAT against what stands, so later entries are taken back first. */
export async function hasLaterMarginRecovery(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
): Promise<boolean> {
  const standing = {
    tenant_id: tenantId,
    reason: InvoiceWriteOffReason.RECOVERY,
    reversed_on: null,
  };
  const row = await tx.invoiceWriteOff.findFirst({
    where: { ...standing, payment_id: paymentId },
    select: { invoice_id: true, createdAt: true, tax_lines: true },
  });
  if (!row || !standingTaxLines([row]).some(({ margin }) => margin)) {
    return false;
  }
  const later = await tx.invoiceWriteOff.findFirst({
    where: {
      ...standing,
      reason: { in: [...BAD_DEBT_LEDGER_REASONS] },
      invoice_id: row.invoice_id,
      createdAt: { gt: row.createdAt },
    },
    select: { id: true },
  });
  return later !== null;
}

/** AUT-4237: a credit note written after a recovery would take the VAT back twice once the write-off revives. */
export async function isCreditedSinceRecovery(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
): Promise<boolean> {
  const row = await tx.invoiceWriteOff.findFirst({
    where: {
      tenant_id: tenantId,
      payment_id: paymentId,
      reason: InvoiceWriteOffReason.RECOVERY,
      reversed_on: null,
    },
    select: { invoice_id: true, createdAt: true },
  });
  if (!row) return false;
  const credit = await tx.creditNote.findFirst({
    where: {
      tenant_id: tenantId,
      original_invoice_id: row.invoice_id,
      status: CreditNoteStatus.FINALIZED,
      finalized_at: { gt: row.createdAt },
    },
    select: { id: true },
  });
  return credit !== null;
}

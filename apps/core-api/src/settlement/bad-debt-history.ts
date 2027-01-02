import { InvoiceWriteOffReason, type Prisma } from '@prisma/client';
import {
  BANK_USER_NAME_SELECT,
  userDisplayName,
} from '../bank-reconciliation/bank-user-display-name.js';
import {
  BAD_DEBT_LEDGER_REASONS,
  type BadDebtReason,
} from '../finance/receivables/invoice-balance.js';
import type { BadDebtEntryDto } from './dto/bad-debt.dto.js';

const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

/** The write-offs of an invoice and what came in on them, oldest first; reversed entries stay visible. */
export async function loadBadDebtHistory(
  db: Pick<Prisma.TransactionClient, 'invoiceWriteOff'>,
  tenantId: string,
  invoiceId: string,
): Promise<BadDebtEntryDto[]> {
  const rows = await db.invoiceWriteOff.findMany({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      reason: { in: [...BAD_DEBT_LEDGER_REASONS] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { created_by_user: { select: BANK_USER_NAME_SELECT } },
  });
  return rows.map((row) => ({
    id: row.id,
    reason: row.reason as BadDebtReason | typeof InvoiceWriteOffReason.RECOVERY,
    amount: row.amount.abs().toFixed(2),
    net: row.net.abs().toFixed(2),
    tax: row.tax.abs().toFixed(2),
    feeAmount: row.fee_amount?.toFixed(2) ?? null,
    uncollectibleOn: day(row.uncollectible_on),
    bookedOn: day(row.booked_on)!,
    reversedOn: day(row.reversed_on),
    createdByName: userDisplayName(row.created_by_user) ?? null,
    evidenceFileName: row.evidence_file_name,
  }));
}

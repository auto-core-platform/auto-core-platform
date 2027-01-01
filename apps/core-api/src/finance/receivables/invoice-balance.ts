import {
  CreditNoteStatus,
  InvoiceWriteOffReason,
  PaymentStatus,
  Prisma,
} from '@prisma/client';

export type DecimalInput =
  Prisma.Decimal | string | number | { toFixed: (digits?: number) => string };

export type InvoiceBalanceCreditNote = {
  status: CreditNoteStatus;
  total_gross: DecimalInput;
};

export type InvoiceBalancePayment = {
  id?: string;
  status: PaymentStatus;
  amount: DecimalInput;
};

/** AUT-2915: a rest written off (Skonto/Kleinbetrag) together with a payment; reversed ones do not count. */
export type InvoiceBalanceWriteOff = {
  payment_id?: string | null;
  reason?: InvoiceWriteOffReason;
  reversed_on?: Date | null;
  amount: DecimalInput;
};

/** AUT-4237: reasons of a bad-debt write-off, recorded by hand with evidence. */
export const BAD_DEBT_REASONS = [
  InvoiceWriteOffReason.INSOLVENCY,
  InvoiceWriteOffReason.SETTLEMENT_OR_JUDGEMENT,
  InvoiceWriteOffReason.OWN_WAIVER,
] as const;

export type BadDebtReason = (typeof BAD_DEBT_REASONS)[number];

/** The bad debts and what later came in on them (negative rows); together the part still written off. */
export const BAD_DEBT_LEDGER_REASONS: readonly InvoiceWriteOffReason[] = [
  ...BAD_DEBT_REASONS,
  InvoiceWriteOffReason.RECOVERY,
];

export type InvoiceBalanceInput = {
  total_gross: DecimalInput;
  write_offs?: readonly InvoiceBalanceWriteOff[];
  credit_notes?: readonly InvoiceBalanceCreditNote[];
  payments?: readonly InvoiceBalancePayment[];
};

export type InvoiceBalance = {
  gross: Prisma.Decimal;
  credited: Prisma.Decimal;
  paid: Prisma.Decimal;
  writtenOff: Prisma.Decimal;
  /** AUT-4237: part of `writtenOff` that is still a bad debt; money for it may still come in. */
  badDebt: Prisma.Decimal;
  pending: Prisma.Decimal;
  outstanding: Prisma.Decimal;
  signedBalance: Prisma.Decimal;
};

export type InvoiceBalanceSqlRow = {
  invoice_id: string;
  gross: DecimalInput;
  credited: DecimalInput;
  paid: DecimalInput;
  written_off?: DecimalInput;
  bad_debt?: DecimalInput;
  pending: DecimalInput;
  outstanding: DecimalInput;
  signed_balance: DecimalInput;
};

const SETTLED_PAYMENT_STATUSES = new Set<string>([
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
]);

const PENDING_PAYMENT_STATUSES = new Set<string>([
  PaymentStatus.PENDING,
  PaymentStatus.UNKNOWN,
]);

function toMoneyDecimal(value: DecimalInput): Prisma.Decimal {
  if (Prisma.Decimal.isDecimal(value)) {
    return value.toDecimalPlaces(2);
  }
  if (typeof value === 'object' && value !== null) {
    return new Prisma.Decimal(value.toFixed(2)).toDecimalPlaces(2);
  }
  return new Prisma.Decimal(value).toDecimalPlaces(2);
}

/** Standing write-offs; rows loaded without the relation have none, every reader of real invoices selects it. */
function sumWriteOffs(
  invoice: InvoiceBalanceInput,
  excludePaymentId: string | undefined,
  reasons?: readonly InvoiceWriteOffReason[],
): Prisma.Decimal {
  return (invoice.write_offs ?? [])
    .filter(
      (writeOff) =>
        !writeOff.reversed_on &&
        !(excludePaymentId && writeOff.payment_id === excludePaymentId) &&
        (!reasons ||
          (!!writeOff.reason && reasons.includes(writeOff.reason))),
    )
    .reduce(
      (sum, writeOff) => sum.plus(toMoneyDecimal(writeOff.amount)),
      new Prisma.Decimal(0),
    );
}

export function computeInvoiceBalance(
  invoice: InvoiceBalanceInput,
  options?: { excludePaymentId?: string },
): InvoiceBalance {
  const gross = toMoneyDecimal(invoice.total_gross);

  let credited = new Prisma.Decimal(0);
  for (const creditNote of invoice.credit_notes ?? []) {
    if (creditNote.status === CreditNoteStatus.FINALIZED) {
      credited = credited.plus(toMoneyDecimal(creditNote.total_gross));
    }
  }
  credited = credited.toDecimalPlaces(2);

  let paid = new Prisma.Decimal(0);
  let pending = new Prisma.Decimal(0);
  for (const payment of invoice.payments ?? []) {
    if (options?.excludePaymentId && payment.id === options.excludePaymentId) {
      continue;
    }
    if (SETTLED_PAYMENT_STATUSES.has(payment.status)) {
      paid = paid.plus(toMoneyDecimal(payment.amount));
    } else if (PENDING_PAYMENT_STATUSES.has(payment.status)) {
      pending = pending.plus(toMoneyDecimal(payment.amount));
    }
  }
  paid = paid.toDecimalPlaces(2);
  pending = pending.toDecimalPlaces(2);

  const writtenOff = sumWriteOffs(invoice, options?.excludePaymentId);
  const badDebt = sumWriteOffs(
    invoice,
    options?.excludePaymentId,
    BAD_DEBT_LEDGER_REASONS,
  );

  const signedBalance = gross
    .minus(credited)
    .minus(paid)
    .minus(writtenOff)
    .toDecimalPlaces(2);
  const outstanding = Prisma.Decimal.max(0, signedBalance).toDecimalPlaces(2);

  return {
    gross,
    credited,
    paid,
    writtenOff,
    badDebt,
    pending,
    outstanding,
    signedBalance,
  };
}

export function invoiceBalanceSelect(tenantId: string) {
  return {
    total_gross: true,
    credit_notes: {
      where: {
        tenant_id: tenantId,
        status: CreditNoteStatus.FINALIZED,
      },
      orderBy: { id: 'asc' as const },
      select: {
        id: true,
        status: true,
        total_gross: true,
      },
    },
    payments: {
      where: {
        tenant_id: tenantId,
        status: {
          in: [
            PaymentStatus.SETTLED,
            PaymentStatus.SETTLED_EXTERNAL,
            PaymentStatus.PENDING,
            PaymentStatus.UNKNOWN,
          ],
        },
      },
      orderBy: { id: 'asc' as const },
      select: {
        id: true,
        status: true,
        amount: true,
      },
    },
    write_offs: {
      where: { tenant_id: tenantId, reversed_on: null },
      select: {
        payment_id: true,
        reason: true,
        amount: true,
        reversed_on: true,
      },
    },
  } satisfies Prisma.InvoiceSelect;
}

/**
 * Composable SQL counterpart to `computeInvoiceBalance` for WHERE / ORDER BY / GROUP BY.
 * Returns one row per invoice in `tenantId` with exact 2-decimal NUMERIC columns.
 */
export function invoiceBalanceSql(tenantId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT
      i.id AS invoice_id,
      ROUND(i.total_gross, 2) AS gross,
      ROUND(COALESCE(cn.credited, 0), 2) AS credited,
      ROUND(COALESCE(p.paid, 0), 2) AS paid,
      ROUND(COALESCE(w.written_off, 0), 2) AS written_off,
      ROUND(COALESCE(w.bad_debt, 0), 2) AS bad_debt,
      ROUND(COALESCE(p.pending, 0), 2) AS pending,
      GREATEST(
        0::numeric,
        ROUND(i.total_gross - COALESCE(cn.credited, 0) - COALESCE(p.paid, 0) - COALESCE(w.written_off, 0), 2)
      ) AS outstanding,
      ROUND(i.total_gross - COALESCE(cn.credited, 0) - COALESCE(p.paid, 0) - COALESCE(w.written_off, 0), 2) AS signed_balance
    FROM invoices i
    LEFT JOIN (
      SELECT
        original_invoice_id AS invoice_id,
        SUM(total_gross) AS credited
      FROM credit_notes
      WHERE tenant_id = ${tenantId}
        AND status = 'FINALIZED'::"CreditNoteStatus"
      GROUP BY original_invoice_id
    ) cn ON cn.invoice_id = i.id
    LEFT JOIN (
      SELECT
        invoice_id,
        SUM(amount) FILTER (
          WHERE status IN (
            'SETTLED'::"PaymentStatus",
            'SETTLED_EXTERNAL'::"PaymentStatus"
          )
        ) AS paid,
        SUM(amount) FILTER (
          WHERE status IN (
            'PENDING'::"PaymentStatus",
            'UNKNOWN'::"PaymentStatus"
          )
        ) AS pending
      FROM payments
      WHERE tenant_id = ${tenantId}
      GROUP BY invoice_id
    ) p ON p.invoice_id = i.id
    LEFT JOIN (
      SELECT
        invoice_id,
        SUM(amount) AS written_off,
        SUM(amount) FILTER (
          WHERE reason::text NOT IN ('SKONTO', 'SMALL_AMOUNT')
        ) AS bad_debt
      FROM invoice_write_offs
      WHERE tenant_id = ${tenantId}
        AND reversed_on IS NULL
      GROUP BY invoice_id
    ) w ON w.invoice_id = i.id
    WHERE i.tenant_id = ${tenantId}
  `;
}

export function mapInvoiceBalanceSqlRow(
  row: InvoiceBalanceSqlRow,
): InvoiceBalance {
  return {
    gross: toMoneyDecimal(row.gross),
    credited: toMoneyDecimal(row.credited),
    paid: toMoneyDecimal(row.paid),
    writtenOff: toMoneyDecimal(row.written_off ?? 0),
    badDebt: toMoneyDecimal(row.bad_debt ?? 0),
    pending: toMoneyDecimal(row.pending),
    outstanding: toMoneyDecimal(row.outstanding),
    signedBalance: toMoneyDecimal(row.signed_balance),
  };
}

/**
 * Customer credit (overpayment) of one invoice: what is left after paying more than gross minus credit notes.
 * Never more than the money received: a written-off rest (AUT-2915) is not refundable.
 */
export function computeInvoiceCredit(balance: InvoiceBalance): Prisma.Decimal {
  return Prisma.Decimal.max(
    0,
    Prisma.Decimal.min(balance.paid, balance.signedBalance.negated()),
  ).toDecimalPlaces(2);
}

export const INVOICE_PAYMENT_STATES = [
  'OPEN',
  'PARTIAL',
  'PAID',
  'OVERPAID',
  'CREDITED',
  'WRITTEN_OFF',
] as const;

export type InvoicePaymentState = (typeof INVOICE_PAYMENT_STATES)[number];

/**
 * Payment state derived from the balance, never stored (AUT-2660): WRITTEN_OFF when nothing is open because a bad
 * debt was written off (AUT-4237), OVERPAID when paid beyond gross minus
 * credit notes, CREDITED when credit notes alone settle it, PAID when payments (with or without credit
 * notes) settle it, PARTIAL when something was paid or credited but a rest is open, else OPEN.
 */
export function derivePaymentState(
  balance: InvoiceBalance,
): InvoicePaymentState {
  if (balance.signedBalance.lt(0)) return 'OVERPAID';
  if (balance.signedBalance.isZero()) {
    if (balance.badDebt.gt(0)) return 'WRITTEN_OFF';
    return balance.paid.isZero() && balance.credited.gt(0)
      ? 'CREDITED'
      : 'PAID';
  }
  return balance.paid.gt(0) || balance.credited.gt(0) ? 'PARTIAL' : 'OPEN';
}

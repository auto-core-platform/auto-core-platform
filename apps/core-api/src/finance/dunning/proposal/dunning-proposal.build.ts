import { CustomerType, LegalEntityCountry, Prisma } from '@prisma/client';
import { calendarDateInTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { computeInvoiceBalance } from '../../receivables/invoice-balance.js';
import {
  dunnableOutstanding,
  type FinancedInvoiceInput,
  type FinancingFacts,
} from '../../../vehicle-stock/financing/vehicle-sale-financing.rules.js';
import { daysOverdue } from '../../receivables/receivables-bucket.js';
import {
  awaitsEarlierNotice,
  isInDefaultDe,
  type NoticedPosition,
} from './dunning-proposal.history.js';
import {
  companyPositionFee,
  dateDay,
  hasValidDueDay,
  isBlockActive,
  privateNoticeFee,
  proposedLevel,
  type ProposalLevelConfig,
} from './dunning-proposal.rules.js';

const TIME_ZONE = 'Europe/Vienna';

export type ProposalInvoiceRow = FinancedInvoiceInput & {
  vehicle_sale?: { financing: FinancingFacts | null } | null;
  id: string;
  invoice_number: string | null;
  customer_id: string;
  date_day: Date;
  due_date: Date | null;
  currency: string | null;
  customer: {
    type: CustomerType;
    dunning_block: { block_until: Date | null } | null;
  };
  dunning_state: {
    current_level: number;
    blocked: boolean;
    block_until: Date | null;
  } | null;
  dunningPositions?: readonly NoticedPosition[];
};

export type ProposalPosition = {
  invoiceId: string;
  invoiceNumber: string | null;
  invoiceDay: string;
  dueDay: string;
  daysOverdue: number;
  level: number;
  outstanding: Prisma.Decimal;
  fee: Prisma.Decimal;
  /** Fees are allowed: always in Austria, in Germany only once the customer is in default (AUT-4872). */
  feeAllowed: boolean;
  /** The flat fee was left out because it is not allowed yet. */
  feeWithheld: boolean;
};

export type ProposalNotice = {
  customerId: string;
  customerType: CustomerType;
  level: number;
  outstandingTotal: Prisma.Decimal;
  feeTotal: Prisma.Decimal;
  /** Positions whose fee is left out because the customer is not in default yet. */
  feeWithheldCount: number;
  positions: ProposalPosition[];
};

export type PaymentTermMissing = {
  invoiceId: string;
  invoiceNumber: string | null;
  customerId: string;
};

export type ProposalContext = {
  today: string;
  levels: readonly ProposalLevelConfig[];
  flatFeeEnabled: boolean;
  /** Country of the legal entity that sends the notices. */
  countryIso: LegalEntityCountry;
};

type Evaluation =
  | { kind: 'skip' }
  | { kind: 'missing'; entry: PaymentTermMissing }
  | { kind: 'position'; customerId: string; position: ProposalPosition };

export function isBlocked(row: ProposalInvoiceRow, today: string): boolean {
  const state = row.dunning_state;
  const customerBlock = row.customer.dunning_block;
  return (
    (state !== null &&
      isBlockActive(state.blocked, state.block_until, today)) ||
    (customerBlock !== null &&
      isBlockActive(true, customerBlock.block_until, today))
  );
}

function toMissing(row: ProposalInvoiceRow): Evaluation {
  return {
    kind: 'missing',
    entry: {
      invoiceId: row.id,
      invoiceNumber: row.invoice_number,
      customerId: row.customer_id,
    },
  };
}

function positionFee(
  row: ProposalInvoiceRow,
  level: number,
  overdueDays: number,
  ctx: ProposalContext,
): Pick<ProposalPosition, 'fee' | 'feeAllowed' | 'feeWithheld'> {
  const history = row.dunningPositions ?? [];
  const isCompany = row.customer.type === CustomerType.COMPANY;
  const isGerman = ctx.countryIso === LegalEntityCountry.DE;
  const feeAllowed =
    !isGerman ||
    isInDefaultDe({ history, today: ctx.today, overdueDays, isCompany });
  const none = new Prisma.Decimal(0);
  if (!isCompany) return { fee: none, feeAllowed, feeWithheld: false };
  const fee = companyPositionFee({
    level,
    // A German level-1 letter can go out without the fee, so there the level does not say whether it was charged.
    alreadyCharged: isGerman
      ? history.some((entry) => entry.holds_b2b_flat_fee)
      : (row.dunning_state?.current_level ?? 0) >= 1,
    flatFeeEnabled: ctx.flatFeeEnabled,
  });
  return feeAllowed
    ? { fee, feeAllowed, feeWithheld: false }
    : { fee: none, feeAllowed, feeWithheld: fee.gt(0) };
}

function toPosition(
  row: ProposalInvoiceRow,
  balance: { outstanding: Prisma.Decimal },
  days: { invoiceDay: string; dueDay: string },
  ctx: ProposalContext,
): Evaluation {
  const overdue = daysOverdue(days.dueDay, ctx.today);
  const history = row.dunningPositions ?? [];
  const level = proposedLevel(
    ctx.levels,
    overdue,
    Math.max(
      row.dunning_state?.current_level ?? 0,
      ...history.map((entry) => entry.level),
    ),
    history.length > 0,
  );
  if (
    !level ||
    awaitsEarlierNotice(history, ctx.today) ||
    balance.outstanding.lt(level.min_amount)
  ) {
    return { kind: 'skip' };
  }
  return {
    kind: 'position',
    customerId: row.customer_id,
    position: {
      invoiceId: row.id,
      invoiceNumber: row.invoice_number,
      invoiceDay: days.invoiceDay,
      dueDay: days.dueDay,
      daysOverdue: overdue,
      level: level.level,
      outstanding: balance.outstanding,
      ...positionFee(row, level.level, overdue, ctx),
    },
  };
}

function evaluate(row: ProposalInvoiceRow, ctx: ProposalContext): Evaluation {
  const balance = {
    ...computeInvoiceBalance(row),
    outstanding: dunnableOutstanding(row),
  };
  if ((row.currency ?? 'EUR') !== 'EUR' || !balance.outstanding.gt(0)) {
    return { kind: 'skip' };
  }
  const invoiceDay = dateDay(row.date_day);
  const dueDay = row.due_date
    ? calendarDateInTimeZone(row.due_date, TIME_ZONE)
    : null;
  if (dueDay === null || !hasValidDueDay(dueDay, invoiceDay)) {
    return toMissing(row);
  }
  if (isBlocked(row, ctx.today) || balance.pending.gt(0)) {
    return { kind: 'skip' };
  }
  return toPosition(row, balance, { invoiceDay, dueDay }, ctx);
}

/** Positions per invoice with their own level, before grouping. */
export function evaluateInvoices(
  rows: readonly ProposalInvoiceRow[],
  ctx: ProposalContext,
): {
  positions: Array<{
    customerId: string;
    customerType: CustomerType;
    position: ProposalPosition;
  }>;
  missing: PaymentTermMissing[];
} {
  const positions: Array<{
    customerId: string;
    customerType: CustomerType;
    position: ProposalPosition;
  }> = [];
  const missing: PaymentTermMissing[] = [];
  for (const row of rows) {
    const result = evaluate(row, ctx);
    if (result.kind === 'missing') missing.push(result.entry);
    if (result.kind === 'position') {
      positions.push({
        customerId: result.customerId,
        customerType: row.customer.type,
        position: result.position,
      });
    }
  }
  return { positions, missing };
}

/** Adds postage and consumer fee, or counts the invoices they are left out for. */
function addPrivateFee(
  notice: ProposalNotice,
  config: ProposalLevelConfig,
): void {
  const fee = privateNoticeFee(config);
  if (!fee.gt(0)) return;
  const reminders = notice.positions.filter((position) => position.level >= 1);
  if (reminders.some((position) => position.feeAllowed)) {
    notice.feeTotal = notice.feeTotal.plus(fee);
  } else {
    notice.feeWithheldCount = reminders.length;
  }
}

/** One notice per customer: level = highest position level, fees shown apart from the outstanding. */
export function groupNotices(
  entries: ReadonlyArray<{
    customerId: string;
    customerType: CustomerType;
    position: ProposalPosition;
  }>,
  levels: readonly ProposalLevelConfig[],
): ProposalNotice[] {
  const byCustomer = new Map<string, ProposalNotice>();
  for (const { customerId, customerType, position } of entries) {
    const notice = byCustomer.get(customerId) ?? {
      customerId,
      customerType,
      level: 0,
      outstandingTotal: new Prisma.Decimal(0),
      feeTotal: new Prisma.Decimal(0),
      feeWithheldCount: 0,
      positions: [],
    };
    notice.positions.push(position);
    notice.level = Math.max(notice.level, position.level);
    notice.outstandingTotal = notice.outstandingTotal.plus(
      position.outstanding,
    );
    notice.feeTotal = notice.feeTotal.plus(position.fee);
    if (position.feeWithheld) notice.feeWithheldCount += 1;
    byCustomer.set(customerId, notice);
  }
  for (const notice of byCustomer.values()) {
    const config = levels.find((entry) => entry.level === notice.level);
    if (notice.customerType === CustomerType.PRIVATE && config) {
      addPrivateFee(notice, config);
    }
    notice.positions.sort(
      (a, b) =>
        a.dueDay.localeCompare(b.dueDay) ||
        a.invoiceId.localeCompare(b.invoiceId),
    );
  }
  return [...byCustomer.values()];
}

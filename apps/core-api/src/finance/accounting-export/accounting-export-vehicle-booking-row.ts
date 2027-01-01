import { Prisma } from '@prisma/client';
import type {
  AccountingExportBlocker,
  AccountingExportBlockerCode,
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

type PlainBooking = {
  id: string;
  kind:
    | 'VEHICLE_PURCHASE'
    | 'VEHICLE_PURCHASE_OFFSET'
    | 'VEHICLE_TRADE_IN_CORRECTION'
    | 'VEHICLE_TRADE_IN_RETURN'
    | 'VEHICLE_PREPARATION_COST'
    | 'VEHICLE_COST_OF_SALE';
  number: string;
  date: string;
  amount: Prisma.Decimal;
  account: string;
  counterAccount: string;
  text: string;
};

/** One booking without tax: `account` is debited (S) against `counterAccount`. */
export function plainRow(booking: PlainBooking): AccountingExportBookingRow {
  return {
    documentId: booking.id,
    documentKind: booking.kind,
    documentNumber: booking.number,
    documentDate: booking.date,
    lineId: booking.id,
    polarity: 'S',
    net: booking.amount.toFixed(2),
    tax: '0.00',
    taxRate: '0.00',
    gross: booking.amount.toFixed(2),
    debtorAccount: booking.account,
    revenueAccount: booking.counterAccount,
    buKey: null,
    bookingText: booking.text.slice(0, 60),
  };
}

export function toBlockers(
  issues: { code: AccountingExportBlockerCode; message: string }[],
  candidate: Pick<AccountingExportCandidate, 'id' | 'kind' | 'number'>,
): AccountingExportBlocker[] {
  return issues.map((issue) => ({
    ...issue,
    documentId: candidate.id,
    documentKind: candidate.kind,
    documentNumber: candidate.number,
  }));
}

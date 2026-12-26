import { Prisma } from '@prisma/client';
import type { BankCredit } from './not-exported-bank-credits.js';

export type ControlSum = {
  month: string;
  iban: string;
  received: string;
  exported: string;
  notExported: string;
  /** `received - exported - notExported`; anything but 0.00 means money that is neither booked nor listed. */
  difference: string;
};

const ZERO = new Prisma.Decimal(0);

/** One row per month and bank account that received money, months ascending. */
export function buildControlSums(credits: readonly BankCredit[]): ControlSum[] {
  const groups = new Map<string, BankCredit[]>();
  for (const credit of credits) {
    const key = `${credit.date.slice(0, 7)}|${credit.iban}`;
    const group = groups.get(key);
    if (group) group.push(credit);
    else groups.set(key, [credit]);
  }
  return [...groups.keys()].sort().map((key) => {
    const group = groups.get(key)!;
    const sum = (amountOf: (credit: BankCredit) => Prisma.Decimal) =>
      group.reduce((total, credit) => total.plus(amountOf(credit)), ZERO);
    const received = sum((credit) => credit.amount);
    const exported = sum((credit) => credit.exported);
    const notExported = sum((credit) =>
      credit.leftOut.plus(credit.notExported?.amount ?? ZERO),
    );
    return {
      month: key.slice(0, 7),
      iban: group[0].iban,
      received: received.toFixed(2),
      exported: exported.toFixed(2),
      notExported: notExported.toFixed(2),
      difference: received.minus(exported).minus(notExported).toFixed(2),
    };
  });
}

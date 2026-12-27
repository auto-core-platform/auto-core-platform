import { BadRequestException, ConflictException } from '@nestjs/common';
import { SalesOrderStatus } from '@prisma/client';
import { siteDayDate } from '../../common/i18n/vienna-date-time.js';

/** AUT-3370: a parts quote promises a price only; it takes no stock, no money and no invoice. */
export const SALES_QUOTE_STATUSES: SalesOrderStatus[] = [
  SalesOrderStatus.QUOTE,
  SalesOrderStatus.QUOTE_REJECTED,
];

export function isSalesQuote(status: SalesOrderStatus): boolean {
  return SALES_QUOTE_STATUSES.includes(status);
}

export function salesQuoteNotAnOrder() {
  return new ConflictException({
    code: 'SALES_QUOTE_NOT_ORDER',
    message: 'This is a quote. Convert it to an order first.',
  });
}

export function assertNotSalesQuote(status: SalesOrderStatus): void {
  if (isSalesQuote(status)) throw salesQuoteNotAnOrder();
}

export function salesQuoteNotOpen() {
  return new ConflictException({
    code: 'SALES_QUOTE_NOT_OPEN',
    message: 'This quote is no longer open.',
  });
}

/** The quote is valid through the whole of its last day in the site time zone. */
export function isSalesQuoteExpired(
  validUntil: Date | null,
  now: Date = new Date(),
): boolean {
  return validUntil !== null && validUntil < siteDayDate(now);
}

/** A new quote must be valid today or later. */
export function parseSalesQuoteValidity(
  value: string,
  now: Date = new Date(),
): Date {
  const validUntil = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(validUntil.getTime()) || validUntil < siteDayDate(now)) {
    throw new BadRequestException({
      code: 'SALES_QUOTE_VALIDITY_PAST',
      message: 'The quote must be valid today or later.',
    });
  }
  return validUntil;
}

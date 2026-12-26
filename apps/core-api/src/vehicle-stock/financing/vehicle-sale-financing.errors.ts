import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

const conflict = (code: string, message: string) => () =>
  new ConflictException({ code, message });
const invalid = (code: string, message: string) => () =>
  new UnprocessableEntityException({ code, message });

export const financingClosed = conflict(
  'VEHICLE_SALE_FINANCING_CLOSED',
  'The financing of a cancelled or reversed sale cannot be changed.',
);
export const financingInvoiceIssued = conflict(
  'VEHICLE_SALE_FINANCING_INVOICE_ISSUED',
  'The invoice is issued. Credit it before changing its recipient.',
);
export const financingBankRequired = invalid(
  'VEHICLE_SALE_FINANCING_BANK_REQUIRED',
  'Enter the bank and the amount it pays.',
);
export const financingAmountTooHigh = invalid(
  'VEHICLE_SALE_FINANCING_AMOUNT_TOO_HIGH',
  'The bank cannot pay more than the price.',
);
export const financingDriverRequired = invalid(
  'VEHICLE_SALE_FINANCING_DRIVER_REQUIRED',
  'A leasing sale needs a leasing company and a different driver.',
);
export const financingTradeInSeller = invalid(
  'VEHICLE_SALE_FINANCING_TRADE_IN_SELLER',
  'Remove the trade-in before changing who drives or buys.',
);

/** A leasing draft bills a company: the driver cannot be picked as its buyer. */
export function assertBuyerIsNotDriver(
  buyerId: string,
  financing: { driver_customer_id: string | null } | null | undefined,
): void {
  if (buyerId === financing?.driver_customer_id) {
    throw financingDriverRequired();
  }
}

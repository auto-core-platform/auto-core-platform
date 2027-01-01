import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { FiscalLock } from '../../finance/fiscal-lock.helpers.js';
import {
  CustomerType,
  Prisma,
  VehicleAcquisitionKind,
  VehiclePurchaseBillDecision,
  VehiclePurchaseStatus,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { vatInGross } from '../vehicle-tax.js';

import Decimal = Prisma.Decimal;

/** AUT-4605: the supplier bill of a received car compared with the price it was received at. */
export const VEHICLE_BILL_ERROR_CODES = {
  NOT_ELIGIBLE: 'VEHICLE_BILL_NOT_ELIGIBLE',
  EXISTS: 'VEHICLE_BILL_EXISTS',
  ALREADY_SUPPLIER_BILL: 'VEHICLE_BILL_ALREADY_SUPPLIER_BILL',
  AMOUNT_INVALID: 'VEHICLE_BILL_AMOUNT_INVALID',
  DATE_INVALID: 'VEHICLE_BILL_DATE_INVALID',
  DOCUMENT_NOT_PDF: 'VEHICLE_BILL_DOCUMENT_NOT_PDF',
  VAT_INVALID: 'VEHICLE_BILL_VAT_INVALID',
} as const;

export function billConflict(
  code: keyof typeof VEHICLE_BILL_ERROR_CODES,
  message: string,
): never {
  throw new ConflictException({
    code: VEHICLE_BILL_ERROR_CODES[code],
    message,
  });
}

export function billInvalid(
  code: keyof typeof VEHICLE_BILL_ERROR_CODES,
  message: string,
): never {
  throw new UnprocessableEntityException({
    code: VEHICLE_BILL_ERROR_CODES[code],
    message,
  });
}

/** Only a received direct purchase from a business gets a bill: a private seller signs a contract. */
export function expectsSupplierBill(purchase: {
  status: VehiclePurchaseStatus;
  acquisition_kind: VehicleAcquisitionKind;
  payable_due_date: Date | null;
  vendor_id: string | null;
  customer: { type: CustomerType } | null;
}): boolean {
  return (
    purchase.status === VehiclePurchaseStatus.RECEIVED &&
    purchase.acquisition_kind === VehicleAcquisitionKind.DIRECT &&
    purchase.payable_due_date !== null &&
    (purchase.vendor_id !== null ||
      purchase.customer?.type === CustomerType.COMPANY)
  );
}

/** Gross of the bill and its signed difference to the received price. */
export function billFigures(price: Decimal, net: number, vat: number) {
  const netAmount = new Decimal(net).toDecimalPlaces(2);
  const vatAmount = new Decimal(vat).toDecimalPlaces(2);
  if (!netAmount.gt(0) || vatAmount.isNegative()) {
    billInvalid('AMOUNT_INVALID', 'The bill amounts are not valid.');
  }
  const gross = netAmount.plus(vatAmount);
  return {
    net: netAmount,
    vat: vatAmount,
    gross,
    difference: gross.minus(price),
  };
}

/** Refuses a bill VAT that contradicts how the car was bought: only a purchase with shown VAT has any. */
export function assertBillVat(
  vat: number,
  taxBasis: VehiclePurchaseTaxBasis | null,
): void {
  if (taxBasis === null) return;
  if ((taxBasis === VehiclePurchaseTaxBasis.VAT_SHOWN) !== vat > 0) {
    billInvalid(
      'VAT_INVALID',
      'The VAT does not match the tax of the purchase.',
    );
  }
}

/** VAT contained in the received price; prefills the bill form. */
export function includedVat(
  price: Decimal,
  taxBasis: VehiclePurchaseTaxBasis | null,
  vatRate: Decimal,
): Decimal {
  return taxBasis === VehiclePurchaseTaxBasis.VAT_SHOWN
    ? vatInGross(price, vatRate)
    : new Decimal(0);
}

/** What the seller is owed: an accepted bill replaces the price, a complaint leaves it. */
export function payableAmount(
  price: Decimal,
  bill:
    | { decision: VehiclePurchaseBillDecision; difference: Decimal }
    | null
    | undefined,
): Decimal {
  return bill?.decision === VehiclePurchaseBillDecision.ACCEPTED
    ? price.plus(bill.difference)
    : price;
}

/**
 * How much the result of an earlier sale changes: cost there is net of the input VAT of a purchase
 * with shown VAT (AUT-3579).
 */
export function resultEffect(input: {
  price: Decimal;
  difference: Decimal;
  taxBasis: VehiclePurchaseTaxBasis | null;
  vatRate: Decimal;
}): Decimal {
  if (input.taxBasis !== VehiclePurchaseTaxBasis.VAT_SHOWN) {
    return input.difference;
  }
  const net = (gross: Decimal) => gross.minus(vatInGross(gross, input.vatRate));
  return net(input.price.plus(input.difference)).minus(net(input.price));
}

/** The bill day, or the first open day when that day is closed for the caller. */
export function billBookingDay(
  billDay: string,
  lock: FiscalLock | null,
): string {
  const lockDay = lock?.day.toISOString().slice(0, 10);
  if (!lockDay || billDay > lockDay) return billDay;
  const next = new Date(`${lockDay}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** Noon UTC is the same calendar day in every European time zone. */
export function bookingInstant(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

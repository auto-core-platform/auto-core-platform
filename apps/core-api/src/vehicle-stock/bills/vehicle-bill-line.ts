import { UnprocessableEntityException } from '@nestjs/common';
import {
  Prisma,
  PurchasePriceChoice,
  PurchaseTaxCode,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { lineNetAmount } from '../../common/utils/unit-price.js';
import { vatInGross } from '../vehicle-tax.js';
import { billInvalid } from './vehicle-purchase-bill.helpers.js';

import Decimal = Prisma.Decimal;

/** AUT-4881: a line of a supplier bill that names a received car. */
export type VehicleBillLine = {
  id: string;
  description: string;
  quantity: Decimal;
  unit_price: Decimal;
  tax_rate: Decimal;
  line_total: Decimal;
  vehicle_purchase_id: string | null;
};

export type LinkedPurchase = {
  purchase_price: Decimal;
  tax_basis: VehiclePurchaseTaxBasis | null;
};

export type VehicleLineDifference = {
  /** Signed net amount the line is above the received price; decides whether there is a difference. */
  net: Decimal;
  /** The same as it is owed; the vehicle ledger keeps gross amounts. */
  gross: Decimal;
};

/** Net part of the received price at the VAT rate of the line. */
export function netPriceOfLine(
  line: Pick<VehicleBillLine, 'tax_rate'>,
  purchase: Pick<LinkedPurchase, 'purchase_price'>,
): Decimal {
  const price = purchase.purchase_price;
  return price.minus(vatInGross(price, line.tax_rate));
}

/** Null when the net amount is the received one; the cent of the VAT rounding is no difference. */
export function vehicleLineDifference(
  line: VehicleBillLine,
  purchase: LinkedPurchase,
): VehicleLineDifference | null {
  const net = lineNetAmount(line.quantity, line.unit_price).minus(
    netPriceOfLine(line, purchase),
  );
  return net.isZero()
    ? null
    : { net, gross: line.line_total.minus(purchase.purchase_price) };
}

/** The part of the line that is not the car: a complained difference, negative when the bill is too low. */
export function complainedNet(
  line: VehicleBillLine & { price_choice: PurchasePriceChoice | null },
  purchase: LinkedPurchase,
): Decimal {
  if (line.price_choice !== PurchasePriceChoice.COMPLAINT) {
    return new Decimal(0);
  }
  return vehicleLineDifference(line, purchase)?.net ?? new Decimal(0);
}

/**
 * The sale takes the net price out of stock only for a purchase with shown VAT, and a tax-free car from the EU
 * owes acquisition tax, so the line must match the purchase. An open tax type is answered first: it could still
 * become shown VAT.
 */
export function assertVehicleLineVat(
  line: Pick<VehicleBillLine, 'tax_rate'> & { tax_code: PurchaseTaxCode },
  purchase: Pick<LinkedPurchase, 'tax_basis'>,
  standardRate: Decimal,
): void {
  if (!purchase.tax_basis) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_PURCHASE_TAX_BASIS_MISSING',
      message: 'Vehicle purchase tax basis missing.',
    });
  }
  const code =
    purchase.tax_basis === VehiclePurchaseTaxBasis.EU_TAX_FREE
      ? PurchaseTaxCode.INTRA_COMMUNITY
      : PurchaseTaxCode.DOMESTIC;
  const expected =
    purchase.tax_basis === VehiclePurchaseTaxBasis.VAT_SHOWN
      ? standardRate
      : new Decimal(0);
  if (line.tax_code !== code || !line.tax_rate.equals(expected)) {
    billInvalid(
      'VAT_INVALID',
      'The VAT does not match the tax of the purchase.',
    );
  }
}

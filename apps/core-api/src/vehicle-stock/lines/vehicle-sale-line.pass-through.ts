import { UnprocessableEntityException } from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineTaxRule,
  type VehicleSaleLineType,
} from '@prisma/client';
import {
  PASS_THROUGH_LINE_TYPES,
  VEHICLE_SALE_LINE_INVALID,
  VEHICLE_SALE_PASS_THROUGH_UNCONFIRMED,
} from './vehicle-sale-line.rules.js';

export type LineTaxRequest = {
  tax_rule?: VehicleSaleLineTaxRule;
  pass_through_reference?: string;
  pass_through_confirmed?: boolean;
};

export type LineTaxColumns = {
  tax_rule: VehicleSaleLineTaxRule;
  tax_rate: Prisma.Decimal;
  pass_through_reference: string | null;
  tax_confirmed_by: string | null;
  tax_confirmed_at: Date | null;
};

/**
 * AUT-4550: the VAT rule of a line. Money paid in the customer's name carries no VAT and needs the receipt
 * number of the authority and a confirmation, on every save of such a line.
 */
export function lineTaxColumns(
  type: VehicleSaleLineType,
  rule: VehicleSaleLineTaxRule,
  request: LineTaxRequest,
  context: {
    siteRate: Prisma.Decimal;
    actorUserId: string | null;
    storedReference?: string | null;
  },
): LineTaxColumns {
  if (rule === VehicleSaleLineTaxRule.NOVA) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_LINE_INVALID,
      message: 'NoVA is added as its own position.',
    });
  }
  if (rule !== VehicleSaleLineTaxRule.PASS_THROUGH) {
    return {
      tax_rule: rule,
      tax_rate: context.siteRate,
      pass_through_reference: null,
      tax_confirmed_by: null,
      tax_confirmed_at: null,
    };
  }
  if (!PASS_THROUGH_LINE_TYPES.includes(type)) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_LINE_INVALID,
      message: 'This position cannot be money paid for the customer.',
    });
  }
  const reference = (
    request.pass_through_reference ??
    context.storedReference ??
    ''
  ).trim();
  if (!reference || request.pass_through_confirmed !== true) {
    throw new UnprocessableEntityException({
      code: VEHICLE_SALE_PASS_THROUGH_UNCONFIRMED,
      message: 'Receipt number and confirmation are required.',
    });
  }
  return {
    tax_rule: rule,
    tax_rate: new Prisma.Decimal(0),
    pass_through_reference: reference,
    tax_confirmed_by: context.actorUserId,
    tax_confirmed_at: new Date(),
  };
}

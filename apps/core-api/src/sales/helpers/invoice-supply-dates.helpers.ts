import { BadRequestException } from '@nestjs/common';

type SupplyDateInput = {
  supplyDateFrom?: string | null;
  supplyDateTo?: string | null;
};

type SupplyDateStored = {
  supply_date_from: Date | null;
  supply_date_to: Date | null;
};

export const INVOICE_SUPPLY_ERROR_CODES = {
  DATE_INVALID: 'INVOICE_SUPPLY_DATE_INVALID',
  DUE_DATE_INVALID: 'INVOICE_DUE_DATE_INVALID',
  PERIOD_INVALID: 'INVOICE_SUPPLY_PERIOD_INVALID',
} as const;

export function parseSupplyDate(
  value: string,
  code: string = INVOICE_SUPPLY_ERROR_CODES.DATE_INVALID,
): Date {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException({
      code,
      message: 'Date is not a valid calendar date',
    });
  }
  return parsed;
}

function pick(
  incoming: string | null | undefined,
  stored: Date | null,
): Date | null {
  if (incoming === undefined) return stored;
  return incoming === null ? null : parseSupplyDate(incoming);
}

/**
 * Draft header patch for the supply date range. Fields that are not part of the
 * request keep their stored value and are not written.
 */
export function resolveSupplyDatesUpdate(
  input: SupplyDateInput,
  existing: SupplyDateStored,
): { supply_date_from?: Date | null; supply_date_to?: Date | null } {
  if (input.supplyDateFrom === undefined && input.supplyDateTo === undefined) {
    return {};
  }
  const from = pick(input.supplyDateFrom, existing.supply_date_from);
  const to = pick(input.supplyDateTo, existing.supply_date_to);
  if (to && !from) {
    throw new BadRequestException({
      code: INVOICE_SUPPLY_ERROR_CODES.PERIOD_INVALID,
      message: 'Supply period end requires a supply date',
    });
  }
  if (from && to && to.getTime() < from.getTime()) {
    throw new BadRequestException({
      code: INVOICE_SUPPLY_ERROR_CODES.PERIOD_INVALID,
      message: 'Supply period end must not be before its start',
    });
  }
  return { supply_date_from: from, supply_date_to: to };
}

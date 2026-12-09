import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { isValidVinFormat, normalizeVin } from '../import/vin.validation.js';

export const VEHICLE_PURCHASE_VIN_INVALID = 'VEHICLE_PURCHASE_VIN_INVALID';
export const VEHICLE_PURCHASE_MAKE_REQUIRED = 'VEHICLE_PURCHASE_MAKE_REQUIRED';
export const VEHICLE_PURCHASE_MODEL_REQUIRED =
  'VEHICLE_PURCHASE_MODEL_REQUIRED';
export const VEHICLE_PURCHASE_YEAR_INVALID = 'VEHICLE_PURCHASE_YEAR_INVALID';

export type PurchaseIdentityInput = {
  vin?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
};

type PurchaseIdentityIssue = {
  code: string;
  message: string;
  field: 'vin' | 'make' | 'model' | 'year';
  maxYear?: string;
};

/** Latest plausible model year: next calendar year (pre-registered new models). */
export function maxPurchaseYear(now: Date = new Date()): number {
  return now.getUTCFullYear() + 1;
}

/** Collects the first problem per field; `undefined` fields are skipped (PATCH). */
function findIssues(
  input: PurchaseIdentityInput,
  now: Date,
): PurchaseIdentityIssue[] {
  const issues: PurchaseIdentityIssue[] = [];
  if (input.vin !== undefined) {
    const vin = normalizeVin(input.vin);
    if (vin === null || !isValidVinFormat(vin)) {
      issues.push({
        code: VEHICLE_PURCHASE_VIN_INVALID,
        message: 'vin must be 17 characters of A-Z (without I, O, Q) and 0-9',
        field: 'vin',
      });
    }
  }
  if (input.make !== undefined && !input.make?.trim()) {
    issues.push({
      code: VEHICLE_PURCHASE_MAKE_REQUIRED,
      message: 'make must not be blank',
      field: 'make',
    });
  }
  if (input.model !== undefined && !input.model?.trim()) {
    issues.push({
      code: VEHICLE_PURCHASE_MODEL_REQUIRED,
      message: 'model must not be blank',
      field: 'model',
    });
  }
  const maxYear = maxPurchaseYear(now);
  if (input.year != null && input.year > maxYear) {
    issues.push({
      code: VEHICLE_PURCHASE_YEAR_INVALID,
      message: `year must not be later than ${maxYear}`,
      field: 'year',
      maxYear: String(maxYear),
    });
  }
  return issues;
}

/** POST/PATCH: 400 with a public error code for the first invalid field. */
export function assertPurchaseIdentityInput(
  input: PurchaseIdentityInput,
  now: Date = new Date(),
): void {
  const [issue] = findIssues(input, now);
  if (issue) throw new BadRequestException(issue);
}

/** Receiving a stored draft: same rules, 422 because the request itself is well-formed. */
export function assertPurchaseIdentityForReceipt(
  input: PurchaseIdentityInput,
  now: Date = new Date(),
): void {
  const [issue] = findIssues(input, now);
  if (issue) throw new UnprocessableEntityException(issue);
}

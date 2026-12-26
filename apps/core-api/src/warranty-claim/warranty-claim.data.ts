import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  WARRANTY_FIELDS,
  isWarrantyFieldTyped,
  warrantyFieldKind,
  type WarrantyBrandConfig,
  type WarrantyFieldKey,
  type WarrantyFieldSetting,
} from './warranty-field.catalog.js';

export const WARRANTY_DATA_INVALID = 'WARRANTY_CLAIM_DATA_INVALID';

export type WarrantyClaimData = Partial<Record<WarrantyFieldKey, string>>;

/** A line of the claim as the field logic needs it. */
export interface WarrantyDataLine {
  /** AUT-4352: hours of a labour line whose quantity is not its hours (fixed price). */
  hours?: Prisma.Decimal;
  workshopTaskLineItemId: string;
  lineType: WorkshopLineItemType;
  itemNo: string;
  description: string;
  quantity: Prisma.Decimal;
  netAmount: Prisma.Decimal;
}

/** Everything ACP already knows about the claim, as strings ready for the portal. */
export interface WarrantyKnownValues {
  vin: string;
  firstRegistration: string;
  orderNumber: string;
  mileage: string;
  technician: string;
  advisor: string;
  repairStart: string;
  repairEnd: string;
}

export interface WarrantyFieldContext {
  known: WarrantyKnownValues;
  data: WarrantyClaimData;
  lines: WarrantyDataLine[];
  causingPartLineItemId: string | null;
  mainLabourLineItemId: string | null;
  complaint: string | null;
  causeCorrection: string | null;
  claimedAmountNet: Prisma.Decimal | null;
  photoCount: number;
}

export interface WarrantyFieldValue {
  key: WarrantyFieldKey;
  value: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    DAY.test(value) &&
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().startsWith(value)
  );
}

const KIND_CHECKS: Partial<Record<string, (value: string) => boolean>> = {
  date: isDay,
  int: (value) => /^\d{1,7}$/.test(value),
  decimal: (value) => /^\d{1,7}(\.\d{1,2})?$/.test(value),
};

function invalid(key: WarrantyFieldKey, reason: string): never {
  throw new UnprocessableEntityException({
    code: WARRANTY_DATA_INVALID,
    message: `${WARRANTY_FIELDS[key].label}: ${reason}`,
    field: key,
  });
}

/** Why the value breaks the length or code list the brand set for the field. */
function ruleProblem(
  field: WarrantyFieldSetting,
  value: string,
): string | null {
  if (field.maxLength && [...value].length > field.maxLength) {
    return `at most ${field.maxLength} characters.`;
  }
  return field.codes?.length && !field.codes.includes(value)
    ? 'value is not in the code list.'
    : null;
}

function checkValue(field: WarrantyFieldSetting, value: string): void {
  const kindCheck = KIND_CHECKS[warrantyFieldKind(field.key)];
  if (kindCheck && !kindCheck(value))
    invalid(field.key, 'value is not readable.');
  const problem = ruleProblem(field, value);
  if (problem) invalid(field.key, problem);
}

/**
 * The values to store on the claim. Blank values are dropped. A field the brand does not ask for,
 * an unreadable value, a value over the length or outside the code list is refused.
 */
export function normalizeWarrantyData(
  input: Record<string, unknown>,
  config: WarrantyBrandConfig | null,
): WarrantyClaimData {
  const data: WarrantyClaimData = {};
  for (const [rawKey, raw] of Object.entries(input)) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) continue;
    const field = config?.fields.find((entry) => entry.key === rawKey);
    if (!field || !isWarrantyFieldTyped(field.key)) {
      throw new UnprocessableEntityException({
        code: WARRANTY_DATA_INVALID,
        message: `The brand of this claim has no field ${rawKey.slice(0, 40)}.`,
        field: rawKey.slice(0, 40),
      });
    }
    checkValue(field, value);
    data[field.key] = value;
  }
  return data;
}

function lineLabel(line: WarrantyDataLine | undefined): string {
  return line ? `${line.itemNo} ${line.description}`.trim() : '';
}

function findLine(
  context: WarrantyFieldContext,
  id: string | null,
): WarrantyDataLine | undefined {
  return context.lines.find((line) => line.workshopTaskLineItemId === id);
}

function quantityText(quantity: Prisma.Decimal): string {
  return quantity.toDecimalPlaces(3).toString();
}

function linesOfType(
  context: WarrantyFieldContext,
  type: WorkshopLineItemType,
): WarrantyDataLine[] {
  return context.lines.filter((line) => line.lineType === type);
}

const COMPUTED: Partial<
  Record<
    WarrantyFieldKey,
    (context: WarrantyFieldContext, config: WarrantyBrandConfig) => string
  >
> = {
  dealerNumber: (_context, config) => config.dealerNumber ?? '',
  parts: (context) =>
    linesOfType(context, WorkshopLineItemType.PART)
      .map((line) => `${quantityText(line.quantity)} x ${line.itemNo}`)
      .join(', '),
  labourHours: (context) =>
    quantityText(
      linesOfType(context, WorkshopLineItemType.LABOR).reduce(
        (sum, line) => sum.plus(line.hours ?? line.quantity),
        new Prisma.Decimal(0),
      ),
    ),
  complaint: (context) => context.complaint ?? '',
  causeCorrection: (context) => context.causeCorrection ?? '',
  claimedAmount: (context) => context.claimedAmountNet?.toFixed(2) ?? '',
  causingPart: (context) =>
    findLine(context, context.causingPartLineItemId)?.itemNo ?? '',
  mainLabour: (context) =>
    lineLabel(findLine(context, context.mainLabourLineItemId)),
  photo: (context) =>
    context.photoCount > 0 ? String(context.photoCount) : '',
};

function fieldValue(
  key: WarrantyFieldKey,
  context: WarrantyFieldContext,
  config: WarrantyBrandConfig,
): string {
  const computed = COMPUTED[key];
  if (computed) return computed(context, config);
  const known = context.known as unknown as Record<string, string | undefined>;
  return context.data[key] ?? known[key] ?? '';
}

/** Every field of the brand with its value, in the order of the portal. */
export function resolveWarrantyValues(
  config: WarrantyBrandConfig,
  context: WarrantyFieldContext,
): WarrantyFieldValue[] {
  return config.fields.map(({ key }) => ({
    key,
    value: fieldValue(key, context, config),
  }));
}

/**
 * Fields the portal would not take: required ones without a value, and any value (typed or filled in by
 * ACP) that breaks the length or code list as they are set now.
 */
export function missingWarrantyFields(
  config: WarrantyBrandConfig,
  context: WarrantyFieldContext,
): WarrantyFieldKey[] {
  return config.fields
    .filter((field) => {
      const value = fieldValue(field.key, context, config);
      return value ? ruleProblem(field, value) !== null : field.required;
    })
    .map(({ key }) => key);
}

export type WarrantyShareCategory = 'parts' | 'labour' | 'external';

export interface WarrantyShareWarning {
  /** `total`: the claimed amount is above the manufacturer's share of all categories. */
  category: WarrantyShareCategory | 'total';
  limit: string;
  amount: string;
}

function categoryAmounts(
  context: WarrantyFieldContext,
): Record<WarrantyShareCategory, Prisma.Decimal> {
  const sum = (type: WorkshopLineItemType) =>
    linesOfType(context, type).reduce(
      (total, line) => total.plus(line.netAmount),
      new Prisma.Decimal(0),
    );
  return {
    parts: sum(WorkshopLineItemType.PART),
    labour: sum(WorkshopLineItemType.LABOR),
    external: new Prisma.Decimal(context.data.externalWorkAmount ?? 0),
  };
}

/**
 * What the manufacturer is not expected to pay: a category whose share is above its maximum, and a
 * claimed amount above the sum of the shares. A warning only; nothing is refused.
 */
export function warrantyShareWarnings(
  config: WarrantyBrandConfig,
  context: WarrantyFieldContext,
): WarrantyShareWarning[] {
  const warnings: WarrantyShareWarning[] = [];
  let expected = new Prisma.Decimal(0);
  for (const [category, amount] of Object.entries(categoryAmounts(context)) as [
    WarrantyShareCategory,
    Prisma.Decimal,
  ][]) {
    const share = amount.times(config.shares[category] ?? 100).dividedBy(100);
    const max = config.maxAmounts[category];
    const over = max !== undefined && share.greaterThan(max);
    if (over) {
      warnings.push({
        category,
        limit: new Prisma.Decimal(max).toFixed(2),
        amount: share.toFixed(2),
      });
    }
    expected = expected.plus(over ? max : share);
  }
  const claimed = context.claimedAmountNet;
  if (claimed && claimed.greaterThan(expected.toDecimalPlaces(2))) {
    warnings.push({
      category: 'total',
      limit: expected.toFixed(2),
      amount: claimed.toFixed(2),
    });
  }
  return warnings;
}

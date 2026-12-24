import { UnprocessableEntityException } from '@nestjs/common';
import { CustomFieldEntity, CustomFieldType, Prisma } from '@prisma/client';
import {
  CUSTOM_FIELD_CONVERSION_BATCH_SIZE,
  CUSTOM_FIELD_VALUE_INVALID_CODE,
} from './custom-fields.constants.js';
import { asPlainRecord } from './custom-fields.validation.js';

export type OptionReplacement = { from: string; to: string };

export type OptionChange = {
  /** The new options, plus removed ones whose records are not all converted yet. */
  options: string[];
  retired: string[] | null;
  replaced: (OptionReplacement & { count: number })[];
};

export type CustomFieldTarget = {
  tenantId: string;
  entity: CustomFieldEntity;
  key: string;
};

/** String entries of a JSON column that holds an option list. */
export function optionList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function whereValue(target: CustomFieldTarget, value: string) {
  return {
    tenant_id: target.tenantId,
    custom_fields: { path: [target.key], equals: value },
  };
}

function countValue(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  value: string,
): Promise<number> {
  const where = whereValue(target, value);
  return target.entity === CustomFieldEntity.CUSTOMER
    ? tx.customer.count({ where })
    : tx.vehicle.count({ where });
}

/** Records with the same JSON get the same result, so each such group is one write. */
function groupByValues(
  rows: { id: string; custom_fields: Prisma.JsonValue }[],
) {
  const groups = new Map<string, { values: unknown; ids: string[] }>();
  for (const row of rows) {
    const signature = JSON.stringify(row.custom_fields);
    const group = groups.get(signature);
    if (group) group.ids.push(row.id);
    else groups.set(signature, { values: row.custom_fields, ids: [row.id] });
  }
  return [...groups.values()];
}

/**
 * Rewrites one key of at most `limit` records holding `from`. The first write locks those
 * rows (as in the single-record update path), so the values read afterwards are the latest.
 */
async function replaceValue(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  { from, to }: OptionReplacement,
  limit: number,
): Promise<number> {
  const isCustomer = target.entity === CustomFieldEntity.CUSTOMER;
  const batch = {
    where: whereValue(target, from),
    select: { id: true },
    orderBy: { id: 'asc' as const },
    take: limit,
  };
  const ids = (
    isCustomer
      ? await tx.customer.findMany(batch)
      : await tx.vehicle.findMany(batch)
  ).map((row) => row.id);
  if (ids.length === 0) return 0;

  const where = { ...whereValue(target, from), id: { in: ids } };
  const lock = { where, data: { updatedAt: new Date() } };
  const read = { where, select: { id: true, custom_fields: true } };
  if (isCustomer) await tx.customer.updateMany(lock);
  else await tx.vehicle.updateMany(lock);
  const rows = isCustomer
    ? await tx.customer.findMany(read)
    : await tx.vehicle.findMany(read);

  for (const group of groupByValues(rows)) {
    const update = {
      where: { id: { in: group.ids }, tenant_id: target.tenantId },
      data: {
        custom_fields: {
          ...asPlainRecord(group.values),
          [target.key]: to,
        } as Prisma.InputJsonObject,
      },
    };
    if (isCustomer) await tx.customer.updateMany(update);
    else await tx.vehicle.updateMany(update);
  }
  return rows.length;
}

/**
 * A `from` must not be offered any more and its `to` must be. It need not be stored either:
 * a repeated update names options whose records an earlier batch has finished.
 */
function assertReplacements(
  replacements: readonly OptionReplacement[],
  next: readonly string[],
): void {
  const sources = new Set(replacements.map((r) => r.from));
  const valid =
    sources.size === replacements.length &&
    replacements.every((r) => !next.includes(r.from) && next.includes(r.to));
  if (!valid) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message:
        'Each replacement must map a removed option to one of the new options.',
    });
  }
}

/**
 * Moves stored values of removed options as requested, one bounded batch per call. A removed
 * option stays selectable until its records are converted; the same update sent again goes on.
 * Removed options that stay in use are remembered as retired (visible and filterable).
 */
export async function applyOptionChange(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  previous: { options: unknown; retired_options: unknown },
  nextOptions: readonly string[],
  replacements: readonly OptionReplacement[],
): Promise<OptionChange> {
  const removed = optionList(previous.options).filter(
    (option) => !nextOptions.includes(option),
  );
  assertReplacements(replacements, nextOptions);
  const open = replacements.filter((r) => removed.includes(r.from));

  const replaced: OptionChange['replaced'] = [];
  let budget = CUSTOM_FIELD_CONVERSION_BATCH_SIZE;
  for (const replacement of open) {
    if (budget === 0) break;
    const count = await replaceValue(tx, target, replacement, budget);
    budget -= count;
    replaced.push({ ...replacement, count });
  }

  const converting = new Set(open.map((r) => r.from));
  const pending: string[] = [];
  const retired = optionList(previous.retired_options).filter(
    (option) => !nextOptions.includes(option),
  );
  for (const option of removed) {
    if ((await countValue(tx, target, option)) === 0) continue;
    (converting.has(option) ? pending : retired).push(option);
  }

  return {
    options: [...nextOptions, ...pending],
    retired: retired.length > 0 ? retired : null,
    replaced,
  };
}

/**
 * Records of the tenant that hold a value for this field, counted in the database.
 * Only SELECT fields list counts per value; other values never leave the database.
 */
export async function loadCustomFieldUsage(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  definition: {
    type: CustomFieldType;
    options: unknown;
    retired_options: unknown;
  },
): Promise<{ total: number; values: { value: string; count: number }[] }> {
  const where = {
    tenant_id: target.tenantId,
    custom_fields: { path: [target.key], not: Prisma.AnyNull },
  };
  const total =
    target.entity === CustomFieldEntity.CUSTOMER
      ? await tx.customer.count({ where })
      : await tx.vehicle.count({ where });

  const options =
    definition.type === CustomFieldType.SELECT
      ? new Set([
          ...optionList(definition.options),
          ...optionList(definition.retired_options),
        ])
      : [];
  const values: { value: string; count: number }[] = [];
  for (const value of options) {
    const count = await countValue(tx, target, value);
    if (count > 0) values.push({ value, count });
  }
  return { total, values };
}

import { UnprocessableEntityException } from '@nestjs/common';
import {
  type CustomFieldEntity,
  CustomFieldType,
  Prisma,
} from '@prisma/client';
import {
  CUSTOM_FIELD_CONVERSION_BATCH_SIZE,
  CUSTOM_FIELD_VALUE_INVALID_CODE,
} from './custom-fields.constants.js';
import { customFieldTable } from './custom-field-table.js';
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

/** Records of the tenant that hold any value for the field. */
export function whereHolds(target: CustomFieldTarget) {
  return {
    tenant_id: target.tenantId,
    custom_fields: { path: [target.key], not: Prisma.AnyNull },
  };
}

function countValue(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  value: string,
): Promise<number> {
  return customFieldTable(tx, target.entity).count({
    where: whereValue(target, value),
  });
}

/** Records that end up with the same JSON are written together. */
function groupByResult(
  rows: { id: string; custom_fields: Prisma.JsonValue }[],
  rewrite: (values: Record<string, unknown>) => Record<string, unknown>,
) {
  const groups = new Map<
    string,
    { values: Record<string, unknown>; ids: string[] }
  >();
  for (const row of rows) {
    const values = rewrite(asPlainRecord(row.custom_fields));
    const signature = JSON.stringify(values);
    const group = groups.get(signature);
    if (group) group.ids.push(row.id);
    else groups.set(signature, { values, ids: [row.id] });
  }
  return [...groups.values()];
}

/**
 * Rewrites the values of at most `limit` records matching `where`. The first write locks those
 * rows (as in the single-record update path), so the values read afterwards are the latest.
 */
export async function rewriteValues(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  matching: ReturnType<typeof whereValue | typeof whereHolds>,
  limit: number,
  rewrite: (values: Record<string, unknown>) => Record<string, unknown>,
): Promise<number> {
  const table = customFieldTable(tx, target.entity);
  const ids = (
    await table.findMany({
      where: matching,
      select: { id: true },
      orderBy: { id: 'asc' },
      take: limit,
    })
  ).map((row) => row.id);
  if (ids.length === 0) return 0;

  const where = { ...matching, id: { in: ids } };
  await table.updateMany({ where, data: { updatedAt: new Date() } });
  const rows = await table.findMany({
    where,
    select: { id: true, custom_fields: true },
  });

  for (const group of groupByResult(rows, rewrite)) {
    await table.updateMany({
      where: { id: { in: group.ids }, tenant_id: target.tenantId },
      data: { custom_fields: group.values as Prisma.InputJsonObject },
    });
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
    const { from, to } = replacement;
    const count = await rewriteValues(
      tx,
      target,
      whereValue(target, from),
      budget,
      (values) => ({ ...values, [target.key]: to }),
    );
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
  const total = await customFieldTable(tx, target.entity).count({
    where: whereHolds(target),
  });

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

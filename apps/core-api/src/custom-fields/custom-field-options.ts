import { UnprocessableEntityException } from '@nestjs/common';
import { CustomFieldEntity, Prisma } from '@prisma/client';
import { CUSTOM_FIELD_VALUE_INVALID_CODE } from './custom-fields.constants.js';
import { asPlainRecord } from './custom-fields.validation.js';

export type OptionReplacement = { from: string; to: string };

export type OptionChange = {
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

/**
 * Rewrites one key of every record holding `from`. The first write locks those rows (as in
 * the single-record update path), so the values read afterwards are the latest ones.
 */
async function replaceValue(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  { from, to }: OptionReplacement,
): Promise<number> {
  const where = whereValue(target, from);
  const data = { updatedAt: new Date() };
  const select = { id: true, custom_fields: true };
  const isCustomer = target.entity === CustomFieldEntity.CUSTOMER;
  if (isCustomer) await tx.customer.updateMany({ where, data });
  else await tx.vehicle.updateMany({ where, data });
  const rows = isCustomer
    ? await tx.customer.findMany({ where, select })
    : await tx.vehicle.findMany({ where, select });

  for (const row of rows) {
    const update = {
      where: { id: row.id, tenant_id: target.tenantId },
      data: {
        custom_fields: {
          ...asPlainRecord(row.custom_fields),
          [target.key]: to,
        } as Prisma.InputJsonObject,
      },
    };
    if (isCustomer) await tx.customer.update(update);
    else await tx.vehicle.update(update);
  }
  return rows.length;
}

function assertReplacements(
  replacements: readonly OptionReplacement[],
  removed: readonly string[],
  next: readonly string[],
): void {
  const sources = new Set(replacements.map((r) => r.from));
  const valid =
    sources.size === replacements.length &&
    replacements.every((r) => removed.includes(r.from) && next.includes(r.to));
  if (!valid) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_VALUE_INVALID_CODE,
      message:
        'Each replacement must map a removed option to one of the new options.',
    });
  }
}

/**
 * Moves stored values of removed options as requested; removed options that stay
 * in use are remembered as retired (visible and filterable, not selectable).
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
  assertReplacements(replacements, removed, nextOptions);

  const replaced: OptionChange['replaced'] = [];
  for (const replacement of replacements) {
    const count = await replaceValue(tx, target, replacement);
    replaced.push({ ...replacement, count });
  }

  const retired = optionList(previous.retired_options).filter(
    (option) => !nextOptions.includes(option),
  );
  for (const option of removed) {
    if ((await countValue(tx, target, option)) > 0) retired.push(option);
  }

  return { retired: retired.length > 0 ? retired : null, replaced };
}

/** Records of the tenant that hold a value for this field, in total and per value. */
export async function loadCustomFieldUsage(
  tx: Prisma.TransactionClient,
  { tenantId, entity, key }: CustomFieldTarget,
): Promise<{ total: number; values: { value: string; count: number }[] }> {
  const args = {
    where: {
      tenant_id: tenantId,
      custom_fields: { path: [key], not: Prisma.AnyNull },
    },
    select: { custom_fields: true },
  };
  const rows =
    entity === CustomFieldEntity.CUSTOMER
      ? await tx.customer.findMany(args)
      : await tx.vehicle.findMany(args);

  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = String(asPlainRecord(row.custom_fields)[key]);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return {
    total: rows.length,
    values: [...counts].map(([value, count]) => ({ value, count })),
  };
}

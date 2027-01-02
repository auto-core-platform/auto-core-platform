import { UnprocessableEntityException } from '@nestjs/common';
import { CustomFieldEntity, Prisma } from '@prisma/client';
import { assertPdfRenderableText } from '../pdf-typst/typst-snapshot.js';
import { lockTextKey } from '../prisma/locks/advisory-lock.js';
import {
  optionList,
  rewriteValues,
  whereHolds,
  type CustomFieldTarget,
} from './custom-field-options.js';
import { customFieldTable } from './custom-field-table.js';
import { asPlainRecord } from './custom-fields.validation.js';
import {
  CUSTOM_FIELD_KEY_RESERVED_CODE,
  CUSTOM_FIELD_PRINT_CHOICE_REQUIRED_CODE,
  CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED_CODE,
  CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS_CODE,
  MAX_PRINTABLE_CUSTOM_FIELDS_PER_ENTITY,
  RESERVED_CUSTOM_FIELD_KEYS,
} from './custom-fields.constants.js';

/** What to do with the values vehicles already hold when their field becomes printable. */
export const PRINT_EXISTING_VALUES = ['KEEP', 'CLEAR'] as const;
export type PrintExistingValues = (typeof PRINT_EXISTING_VALUES)[number];

const SCAN_BATCH_SIZE = 500;
/** Records named in the answer; `count` always holds the full number. */
const MAX_LISTED_RECORDS = 20;

export type PrintableDefinition = {
  print_on_invoice: boolean;
  archived: boolean;
  label: string;
  label_en: string | null;
  options: unknown;
  retired_options: unknown;
  option_labels_en: unknown;
};

function isRenderable(value: unknown): boolean {
  try {
    assertPdfRenderableText(value);
    return true;
  } catch {
    return false;
  }
}

/** The texts of a definition that an invoice prints. */
function printedTexts(definition: PrintableDefinition) {
  return {
    label: definition.label,
    label_en: definition.label_en,
    // A retired option is printed only where a record holds it; the record check covers that.
    options: optionList(definition.options),
    option_labels_en: Object.values(asPlainRecord(definition.option_labels_en)),
  };
}

async function assertPrintLimit(
  tx: Prisma.TransactionClient,
  { tenantId, entity }: CustomFieldTarget,
): Promise<void> {
  // Two fields switched on at once lock different rows, so the count itself is serialised.
  await lockTextKey(tx, `custom-field-print:${tenantId}:${entity}`);
  const printable = await tx.customFieldDefinition.count({
    where: {
      tenant_id: tenantId,
      entity,
      archived: false,
      print_on_invoice: true,
    },
  });
  if (printable > MAX_PRINTABLE_CUSTOM_FIELDS_PER_ENTITY) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED_CODE,
      message: `At most ${MAX_PRINTABLE_CUSTOM_FIELDS_PER_ENTITY} custom fields per entity can be printed.`,
      params: { max: MAX_PRINTABLE_CUSTOM_FIELDS_PER_ENTITY },
    });
  }
}

/**
 * A value on a vehicle can stem from an earlier owner, so the administrator confirms that the
 * stored values may be printed, or clears them all. Returns the number of vehicles cleared.
 */
async function settleVehicleValues(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  choice: PrintExistingValues | undefined,
): Promise<number> {
  const where = whereHolds(target);
  const count = await tx.vehicle.count({ where });
  if (count === 0 || choice === 'KEEP') return 0;
  // Only the explicit word deletes; anything else is no choice.
  if (choice !== 'CLEAR') {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_PRINT_CHOICE_REQUIRED_CODE,
      message: `${count} vehicles hold a value. Confirm that it may be printed or clear the values.`,
      params: { count },
    });
  }
  const remove = (values: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(values).filter(([key]) => key !== target.key),
    );
  let cleared = 0;
  let batch: number;
  do {
    batch = await rewriteValues(tx, target, where, SCAN_BATCH_SIZE, remove);
    cleared += batch;
  } while (batch > 0);
  return cleared;
}

/** Records whose stored value holds a character the invoice PDF cannot render. */
async function findUnrenderableRecords(
  tx: Prisma.TransactionClient,
  { tenantId, entity, key }: CustomFieldTarget,
): Promise<string[]> {
  const table = customFieldTable(tx, entity);
  const ids: string[] = [];
  let after: string | undefined;
  for (;;) {
    const rows = await table.findMany({
      where: {
        ...whereHolds({ tenantId, entity, key }),
        ...(after ? { id: { gt: after } } : {}),
      },
      select: { id: true, custom_fields: true },
      orderBy: { id: 'asc' },
      take: SCAN_BATCH_SIZE,
    });
    for (const row of rows) {
      if (!isRenderable(asPlainRecord(row.custom_fields)[key])) {
        ids.push(row.id);
      }
    }
    if (rows.length < SCAN_BATCH_SIZE) return ids;
    after = rows[rows.length - 1].id;
  }
}

async function assertPrintableContent(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  after: PrintableDefinition,
  checkRecords: boolean,
): Promise<void> {
  const printTexts = Object.entries(printedTexts(after))
    .filter(([, value]) => !isRenderable(value))
    .map(([field]) => field);
  const ids = checkRecords ? await findUnrenderableRecords(tx, target) : [];
  if (printTexts.length === 0 && ids.length === 0) return;
  throw new UnprocessableEntityException({
    code: CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS_CODE,
    message: 'The invoice PDF cannot render some characters of this field.',
    params: { count: ids.length, entity: target.entity },
    printTexts,
    printRecords: ids.slice(0, MAX_LISTED_RECORDS).map((id) => ({ id })),
  });
}

/**
 * The rules of the print option (ADR-0053), checked on the row as written: throwing rolls the
 * change back. `before` is null for a new definition.
 */
export async function enforcePrintRules(
  tx: Prisma.TransactionClient,
  target: CustomFieldTarget,
  before: PrintableDefinition | null,
  after: PrintableDefinition,
  choice?: PrintExistingValues,
): Promise<{ clearedVehicles: number }> {
  let clearedVehicles = 0;
  if (!after.print_on_invoice) return { clearedVehicles };

  const switchedOn = !before?.print_on_invoice;
  if (switchedOn && RESERVED_CUSTOM_FIELD_KEYS.has(target.key)) {
    throw new UnprocessableEntityException({
      code: CUSTOM_FIELD_KEY_RESERVED_CODE,
      message: `The custom field key "${target.key}" is reserved.`,
    });
  }
  // Archived fields are not printed, so they take a place again only when restored.
  if (!after.archived && (switchedOn || before?.archived)) {
    await assertPrintLimit(tx, target);
  }
  if (
    switchedOn &&
    before !== null &&
    target.entity === CustomFieldEntity.VEHICLE
  ) {
    clearedVehicles = await settleVehicleValues(tx, target, choice);
  }
  if (
    switchedOn ||
    JSON.stringify(printedTexts(before)) !== JSON.stringify(printedTexts(after))
  ) {
    await assertPrintableContent(tx, target, after, switchedOn);
  }
  return { clearedVehicles };
}

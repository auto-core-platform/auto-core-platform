import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertArt9FieldSafety } from './art9-guard.js';
import { displayUpdateData } from './custom-field-search.js';
import {
  CUSTOM_FIELD_VERSION_CONFLICT_CODE,
  DEFAULT_CUSTOM_FIELD_RETENTION_CLASS,
} from './custom-fields.constants.js';
import type { UpdateCustomFieldDefinitionDto } from './dto/custom-field.dto.js';

export function versionConflict(): ConflictException {
  return new ConflictException({
    code: CUSTOM_FIELD_VERSION_CONFLICT_CODE,
    message: 'The custom field was changed in the meantime.',
  });
}

/**
 * The first write of a change: it takes the next version and locks the row, so a second change
 * from the same version gets nothing.
 */
export async function claimVersion(
  tx: Prisma.TransactionClient,
  where: { id: string; tenant_id: string; version: number },
): Promise<void> {
  const claimed = await tx.customFieldDefinition.updateMany({
    where,
    data: { version: { increment: 1 } },
  });
  if (claimed.count === 0) throw versionConflict();
}

/** Both names of a field may point at special categories of personal data. */
export function assertLabelsArt9(
  key: string,
  labels: { label?: string; label_en?: string | null },
  confirmNoArt9: boolean | undefined,
): void {
  for (const label of [labels.label, labels.label_en]) {
    if (label) assertArt9FieldSafety(label, key, confirmNoArt9);
  }
}

/** An empty English label is no label. */
export function englishLabelData(labelEn: string | null | undefined) {
  return labelEn === undefined ? {} : { label_en: labelEn || null };
}

/** The entries that were sent; `undefined` means "leave as it is". */
function sent<T extends Record<string, unknown>>(data: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

function retentionClass(requested: string | undefined): string | undefined {
  return requested === undefined
    ? undefined
    : requested.trim() || DEFAULT_CUSTOM_FIELD_RETENTION_CLASS;
}

/** The columns an update writes from the request itself. */
export function definitionUpdateData(
  type: Parameters<typeof displayUpdateData>[0],
  dto: UpdateCustomFieldDefinitionDto,
) {
  return {
    ...sent({
      // Only `undefined` means "not sent": `null` fails here and nothing is written.
      label: dto.label === undefined ? undefined : dto.label.trim(),
      purpose: dto.purpose === undefined ? undefined : dto.purpose.trim(),
      personal_data: dto.personal_data,
      retention_class: retentionClass(dto.retention_class),
      archived: dto.archived,
      sort_order: dto.sort_order,
      print_on_invoice: dto.print_on_invoice,
    }),
    ...displayUpdateData(type, dto),
    ...englishLabelData(dto.label_en),
  };
}

/** The audit row of an update, with what it did to stored values (numbers only). */
export function withValueChanges<T>(
  after: T,
  replaced: readonly object[],
  clearedVehicles: number,
) {
  return Object.assign(
    {},
    after,
    replaced.length > 0 ? { option_replacements: replaced } : {},
    clearedVehicles > 0 ? { cleared_vehicle_values: clearedVehicles } : {},
  );
}

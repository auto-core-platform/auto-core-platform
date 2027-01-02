import {
  CostBearer,
  CustomFieldEntity,
  CustomFieldType,
  Prisma,
} from '@prisma/client';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import {
  DEFAULT_FORMAT_LOCALE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import { formatDocumentDate } from '../common/format/document-format.js';
import { formatDocumentDecimal } from '../common/format/document-number-format.js';
import { RESERVED_CUSTOM_FIELD_KEYS } from '../custom-fields/custom-fields.constants.js';
import { asPlainRecord } from '../custom-fields/custom-fields.validation.js';

/**
 * AUT-4285 (ADR-0053, spec "Print contract"): the printable custom fields frozen on an issued invoice.
 * One block per source record, so a collective invoice can add blocks without a format change.
 */
export type SnapshotCustomField = {
  key: string;
  type: CustomFieldType;
  /** The stored value; for a select field the option text. */
  value: string | number | boolean;
  /** Label in the document language. */
  label: string;
  /** The text to print; for a select field the option label in the document language. */
  formatted: string;
  /** Display position of the field when the invoice was issued. */
  order: number;
};

export type SnapshotCustomFieldBlock = {
  source_type: CustomFieldEntity;
  source_id: string;
  fields: SnapshotCustomField[];
};

export type PrintableFieldDefinition = {
  entity: CustomFieldEntity;
  key: string;
  type: CustomFieldType;
  label: string;
  label_en: string | null;
  option_labels_en: unknown;
  sort_order: number;
};

/** A record an invoice takes fields from, with its stored values. */
export type CustomFieldSource = {
  type: CustomFieldEntity;
  id: string;
  values: unknown;
};

function formatValue(
  definition: PrintableFieldDefinition,
  value: string | number | boolean,
  locale: DisplayLanguage,
): string {
  if (
    definition.type === CustomFieldType.BOOLEAN &&
    typeof value === 'boolean'
  ) {
    return createPdfTranslator(locale)(
      value ? 'customField.yes' : 'customField.no',
    );
  }
  if (definition.type === CustomFieldType.NUMBER && typeof value === 'number') {
    return formatDocumentDecimal(value, DEFAULT_FORMAT_LOCALE);
  }
  if (
    definition.type === CustomFieldType.DATE &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(value))
  ) {
    // Local noon: a calendar date must not move with the server's time zone.
    return formatDocumentDate(`${value}T12:00:00`, DEFAULT_FORMAT_LOCALE);
  }
  if (definition.type === CustomFieldType.SELECT && locale === 'en') {
    const english = asPlainRecord(definition.option_labels_en)[String(value)];
    if (typeof english === 'string' && english) return english;
  }
  return String(value);
}

function printedValue(value: unknown): string | number | boolean | null {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** One block per source that has a value to print, in the order of the sources. */
export function buildCustomFieldBlocks(
  definitions: readonly PrintableFieldDefinition[],
  sources: readonly CustomFieldSource[],
  locale: DisplayLanguage,
): SnapshotCustomFieldBlock[] {
  const ordered = definitions
    .filter(({ key }) => !RESERVED_CUSTOM_FIELD_KEYS.has(key))
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order || (a.key < b.key ? -1 : +(a.key > b.key)),
    );
  return sources.flatMap((source) => {
    const values = asPlainRecord(source.values);
    const fields = ordered.flatMap((definition) => {
      if (definition.entity !== source.type) return [];
      const value = printedValue(values[definition.key]);
      if (value === null) return [];
      return [
        {
          key: definition.key,
          type: definition.type,
          value,
          // A missing translation never stops an invoice: the other label is frozen.
          label: (locale === 'en' && definition.label_en) || definition.label,
          formatted: formatValue(definition, value, locale),
          order: definition.sort_order,
        },
      ];
    });
    return fields.length > 0
      ? [{ source_type: source.type, source_id: source.id, fields }]
      : [];
  });
}

/** The invoice columns that decide which records are printed. */
export type CustomFieldInvoice = {
  customer_id: string;
  vehicle_id?: string | null;
  workshop_order_id?: string | null;
  vehicle_sale_id?: string | null;
  cost_bearer?: CostBearer | null;
};

/** Header fields of the billed customer; an anonymous sale has none. */
async function customerSource(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<CustomFieldSource[]> {
  const customer = await tx.customer.findFirstOrThrow({
    where: { id: customerId, tenant_id: tenantId },
    select: { id: true, is_walk_in: true, custom_fields: true },
  });
  return customer.is_walk_in
    ? []
    : [
        {
          type: CustomFieldEntity.CUSTOMER,
          id: customer.id,
          values: customer.custom_fields,
        },
      ];
}

/**
 * Fields of the sold vehicle, or of the order and its vehicle. A parts sale has neither. The vehicle of
 * an order is left out when its owner changed since the order took it (the two counts differ).
 */
async function orderAndVehicleSources(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: CustomFieldInvoice,
): Promise<CustomFieldSource[]> {
  const order = invoice.workshop_order_id
    ? await tx.workshopOrder.findFirstOrThrow({
        where: { id: invoice.workshop_order_id, tenant_id: tenantId },
        select: {
          id: true,
          vehicle_id: true,
          custom_fields: true,
          vehicle_owner_change_count: true,
        },
      })
    : null;
  const sources: CustomFieldSource[] = order
    ? [
        {
          type: CustomFieldEntity.WORKSHOP_ORDER,
          id: order.id,
          values: order.custom_fields,
        },
      ]
    : [];
  const soldVehicleId = invoice.vehicle_sale_id ? invoice.vehicle_id : null;
  const vehicleId = order ? order.vehicle_id : soldVehicleId;
  if (!vehicleId) return sources;
  const vehicle = await tx.vehicle.findFirstOrThrow({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { id: true, custom_fields: true, owner_change_count: true },
  });
  if (
    order &&
    order.vehicle_owner_change_count !== vehicle.owner_change_count
  ) {
    return sources;
  }
  return [
    ...sources,
    {
      type: CustomFieldEntity.VEHICLE,
      id: vehicle.id,
      values: vehicle.custom_fields,
    },
  ];
}

/**
 * The blocks to freeze, read in the committing transaction. Nothing is printed when somebody other than
 * the customer bears the cost, or while the platform operator has custom fields switched off.
 */
export async function loadCustomFieldBlocks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: CustomFieldInvoice,
  locale: DisplayLanguage,
): Promise<SnapshotCustomFieldBlock[]> {
  if ((invoice.cost_bearer ?? CostBearer.CUSTOMER) !== CostBearer.CUSTOMER) {
    return [];
  }
  const definitions = await tx.customFieldDefinition.findMany({
    where: { tenant_id: tenantId, print_on_invoice: true, archived: false },
    select: {
      entity: true,
      key: true,
      type: true,
      label: true,
      label_en: true,
      option_labels_en: true,
      sort_order: true,
    },
  });
  if (definitions.length === 0) return [];
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { custom_fields_enabled: true },
  });
  if (!tenant.custom_fields_enabled) return [];
  const sources = [
    ...(await customerSource(tx, tenantId, invoice.customer_id)),
    ...(await orderAndVehicleSources(tx, tenantId, invoice)),
  ];
  return buildCustomFieldBlocks(definitions, sources, locale);
}

/** The snapshot key, absent without any field so that other snapshots keep their hash. */
export function customFieldBlocksSnapshot(
  blocks: SnapshotCustomFieldBlock[] | undefined,
): { custom_field_blocks?: SnapshotCustomFieldBlock[] } {
  return blocks?.length ? { custom_field_blocks: blocks } : {};
}

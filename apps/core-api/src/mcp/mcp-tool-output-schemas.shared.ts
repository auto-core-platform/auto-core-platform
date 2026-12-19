import { LocationType } from '@prisma/client';
import { z } from 'zod';
import { MCP_DOCUMENT_TYPES } from './mcp-document-read.mapper.js';
import { MCP_MAX_PAGE_SIZE } from './mcp.constants.js';

/**
 * Output schemas for the MCP tools (AUT-427). The SDK publishes each one as the tool's
 * outputSchema and checks every successful result against it, so a schema must describe the
 * JSON the handler returns. The rules below hold across the registry:
 *
 * - The SDK accepts an object schema only. A top-level union is not published and is not
 *   checked, so every result is one object here: its success keys and the truncation marker
 *   keys are all optional, and superRefine requires the success keys unless the marker is
 *   present. JSON Schema ignores refinements, so published clients see the looser shape.
 * - Amounts, percents and quantities are decimal strings. Date-times are ISO 8601 UTC strings.
 * - A result over MCP_TOOL_RESULT_MAX_BYTES is replaced by the __truncated__ marker. A keyset
 *   list may drop trailing rows instead and set `truncated`.
 * - Rows that a delegated service returns whole (vehicles, workshop orders) describe their
 *   stable fields and allow the rest, so the schema does not restate every column.
 */

export const idString = z.string().min(1);

export const nullableIdString = idString.nullable();

export const nonEmptyString = z.string().min(1);

export const nullableString = z.string().nullable();

export const count = z.number().int().min(0);

const pageSize = z.number().int().min(1).max(MCP_MAX_PAGE_SIZE);

export const decimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, 'must be a decimal string');

export const nullableDecimalString = decimalString.nullable();

export const isoDateTime = z.iso.datetime();

export const nullableIsoDateTime = isoDateTime.nullable();

export const isoDateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

/** Keyset page envelope: the cursor for the next page, or null on the last page. */
const keysetMeta = z.object({
  page_size: pageSize,
  next_cursor: nonEmptyString.nullable(),
});

/** Offset page envelope for the record reads. */
const offsetMeta = z.object({
  total: count,
  page: z.number().int().min(1),
  page_size: pageSize,
});

/** Offset page envelope of the report and capability reads, which pair a total with a cursor. */
export const totalCursorMeta = z.object({
  total: count,
  page_size: pageSize,
  next_cursor: nonEmptyString.nullable(),
});

/** Camel-case offset envelope of the workshop, vehicle and parts lists. */
export const camelOffsetMeta = z.object({
  total: count,
  page: z.number().int().min(1),
  pageSize,
  pageCount: count,
});

/** search_vehicles: the offset envelope of search_customers plus the deprecated camelCase aliases (AUT-2673). */
export const vehicleSearchMeta = offsetMeta.extend({
  pageSize,
  pageCount: count,
});

export function keysetPageShape<T extends z.ZodType>(row: T) {
  return {
    data: z.array(row),
    meta: keysetMeta,
    truncated: z.boolean(),
  };
}

export function cursorPageShape<T extends z.ZodType>(row: T) {
  return { data: z.array(row), meta: keysetMeta };
}

export function offsetPageShape<T extends z.ZodType>(row: T) {
  return { data: z.array(row), meta: offsetMeta };
}

/** Replaces a result over the cap. The preview is the start of the serialized result. */
export const truncatedMarkerShape = {
  __truncated__: z.literal(true),
  originalBytes: count,
  preview: z.string(),
};

export type Shape = Record<string, z.ZodType>;

export function optionalShape<S extends Shape>(shape: S) {
  return Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, schema.optional()]),
  ) as { [K in keyof S]: z.ZodOptional<S[K]> };
}

/**
 * One tool result: the success body, or the truncation marker. Every key is optional in the
 * published object, and superRefine requires the success keys unless the marker is present.
 */
export function resultOf<S extends Shape>(
  success: S,
  options: { loose?: boolean } = {},
) {
  const requiredKeys = Object.keys(success).filter(
    (key) => !success[key].safeParse(undefined).success,
  );
  const shape = {
    ...optionalShape(success),
    ...optionalShape(truncatedMarkerShape),
  };
  const object = options.loose ? z.looseObject(shape) : z.object(shape);
  return object.superRefine((value, ctx) => {
    const fields = value as Record<string, unknown>;
    if (fields.__truncated__ === true) {
      return;
    }
    for (const key of requiredKeys) {
      if (fields[key] === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required`,
        });
      }
    }
  });
}

/** A location as a link inside another record: no tenant, site or timestamps. */
export const locationRow = z.object({
  id: idString,
  code: z.string(),
  name: z.string(),
  type: z.enum(LocationType),
});

/** A vehicle as a link inside another record: identity, model, and plate. */
export const vehicleLinkRow = z.looseObject({
  id: idString,
  make: z.string(),
  model: z.string(),
  plate: nullableString,
});

const documentOwnerTypes = [
  'invoice',
  'credit_note',
  'workshop_order',
  'vehicle_sale',
] as const;

export const documentRowShape = {
  id: nonEmptyString,
  type: z.enum(MCP_DOCUMENT_TYPES),
  name: nonEmptyString,
  created_at: isoDateTime,
  entity: z.object({ type: z.enum(documentOwnerTypes), id: idString }),
};

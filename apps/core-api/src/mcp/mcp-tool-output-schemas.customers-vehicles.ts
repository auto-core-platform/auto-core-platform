import {
  CustomerSalutation,
  CustomerType,
  VehicleInventoryRole,
  VehicleListingDesiredState,
  VehicleListingExportState,
  VehicleListingPlatform,
  VehicleListingRemoteState,
  VehicleStockStatus,
} from '@prisma/client';
import { z } from 'zod';
import {
  idString,
  nullableIdString,
  nonEmptyString,
  nullableString,
  count,
  decimalString,
  nullableDecimalString,
  isoDateTime,
  nullableIsoDateTime,
  isoDateOnly,
  totalCursorMeta,
  vehicleSearchMeta,
  keysetPageShape,
  offsetPageShape,
  resultOf,
  locationRow,
  vehicleLinkRow,
  documentRowShape,
} from './mcp-tool-output-schemas.shared.js';

const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, 'must be YYYY-MM');

const legacyIdRow = z.object({
  source_system: z.string(),
  external_id: z.string(),
});

const customerFields = {
  legacy_ids: z.array(legacyIdRow).optional(),
  id: idString,
  type: z.enum(CustomerType),
  company_name: nullableString,
  first_name: z.string(),
  last_name: z.string(),
  salutation: z.enum(CustomerSalutation).nullable().optional(),
  title: nullableString.optional(),
  title_suffix: nullableString.optional(),
  letter_salutation: nullableString.optional(),
  email: nullableString,
  phone: nullableString,
  vat_id: nullableString,
  address_street: nullableString,
  address_city: nullableString,
  address_zip: nullableString,
  address_country: nullableString,
  block_level: z.enum(['NONE', 'INVOICING', 'ALL']).optional(),
  block_reason: nullableString.optional(),
  payment_terms_days: z.number().int().nullable().optional(),
  payment_terms_text: nullableString.optional(),
  payment_mode: z.enum(['IMMEDIATE', 'ON_ACCOUNT']).nullable().optional(),
  credit_limit: nullableDecimalString.optional(),
  parts_discount_percent: nullableDecimalString.optional(),
  default_bill_to_customer_id: nullableIdString.optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
};

/** A customer row from the search, which also carries the e-mail consent flag. */
export const customerSearchRow = z.object({
  ...customerFields,
  contact_email_ok: z.boolean(),
});

const pickerlDueSchema = z.object({
  due_month: yearMonth.nullable(),
  status: z.enum(['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN']),
  latest_valid_until: isoDateOnly.nullable(),
  days_remaining: z.number().int().nullable(),
  rule_id: z.enum([
    'm1-legacy-pre-2027',
    'm1-kfg42-from-2027-05-19',
    'de-hu-au',
  ]),
  warnings: z.array(
    z.object({ code: z.string(), message: z.string().optional() }),
  ),
  last_inspected_on: z.string().nullable(),
});

const vehicleContextInspectionRow = z.object({
  id: idString,
  inspection_type: z.string(),
  inspected_on: isoDateOnly,
  plaketten_valid_until: yearMonth,
  station_name: nullableString,
  value_source: z.object({
    table: z.literal('vehicle_inspection_record'),
    resolved_pickerl_rule_id: z.string(),
  }),
  limits: z.object({
    includes_notes: z.literal(false),
    sticker_validity_is_month_granularity: z.literal(true),
    interval_years: z.array(z.number().int().min(1)),
    tolerance_months_before: z.number().int().min(0),
    tolerance_months_after: z.number().int().min(0),
  }),
});

const vehicleContextGewaehrleistungLimits = z
  .object({
    base_period_years: z.number().int(),
    shortened_period_years: z.number().int(),
    presumption_period_years: z.number().int(),
    minimum_vehicle_age_years: z.number().int(),
    scope_note: z.string(),
  })
  .nullable();

const vehicleContextWarrantyPeriodRow = z.object({
  vehicle_sale_id: idString,
  sale_number: nonEmptyString,
  contract_concluded_on: isoDateOnly.nullable(),
  handed_over_on: isoDateOnly.nullable(),
  gewaehrleistung_status: z.string().nullable(),
  gewaehrleistung_ends_on: isoDateOnly.nullable(),
  presumption_ends_on: isoDateOnly.nullable(),
  gewaehrleistung_ends_on_expired: z.boolean(),
  presumption_ends_on_expired: z.boolean(),
  shortened_negotiated: z.boolean(),
  buyer_is_consumer: z.boolean().nullable(),
  value_source: z.object({
    persisted_rule_version: nullableString,
    resolved_rule_set_id: nullableString,
  }),
  limits: vehicleContextGewaehrleistungLimits,
  document_ref: nonEmptyString,
  created_at: isoDateTime,
});

const vehicleListRow = z.looseObject({
  legacy_ids: z.array(legacyIdRow),
  id: idString,
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  vin: nullableString,
  plate: nullableString,
  inventory_role: z.enum(VehicleInventoryRole),
  stock_status: z.enum(VehicleStockStatus).nullable(),
  customer_id: nullableIdString,
  location_id: nullableIdString,
  site_id: nullableIdString,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

const vehicleDetailShape = {
  ...vehicleListRow.shape,
  reserved_for_customer_id: nullableIdString,
  pickerl_due: pickerlDueSchema,
  customer: customerSearchRow.nullable(),
  location: locationRow.nullable(),
  reserved_for_customer: customerSearchRow.nullable(),
  sales: z.array(z.looseObject({ id: idString })),
  invoices: z.array(z.looseObject({ id: idString })),
  purchases: z.array(z.looseObject({ id: idString })),
  sales_orders: z.array(z.looseObject({ id: idString })),
  workshop_orders: z.array(z.looseObject({ id: idString })),
  parties: z.array(z.looseObject({ id: idString })).optional(),
  open_due_dates: z.array(z.looseObject({ id: idString })).optional(),
  open_notices: z.array(z.looseObject({ id: idString })).optional(),
};

/** Order rows of the customer and vehicle history: workshop and sales orders share one shape. */
const orderHistoryRow = z.object({
  id: idString,
  kind: z.enum(['workshop_order', 'sales_order']),
  number: nonEmptyString,
  status: nonEmptyString,
  vehicle: z
    .object({
      id: idString,
      plate: nullableString,
      make: z.string(),
      model: z.string(),
    })
    .nullable(),
  date: isoDateTime,
  total_gross: nullableDecimalString,
});

const pickerlDueRow = z.object({
  vehicle: z.object({
    id: idString,
    make: z.string(),
    model: z.string(),
    plate: nullableString,
  }),
  customer_name: nullableString,
  status: z.enum(['OK', 'DUE_SOON', 'IN_GRACE', 'OVERDUE', 'UNKNOWN']),
  due_date: isoDateOnly.nullable(),
});

export const mcpCustomerVehicleOutputSchemas = {
  search_customers: resultOf(offsetPageShape(customerSearchRow)),
  get_customer: resultOf({
    ...customerFields,
    legacy_ids: z.array(legacyIdRow),
    vehicles: z.array(vehicleLinkRow),
    orders: z.object(keysetPageShape(orderHistoryRow)),
  }),
  get_vehicle: resultOf(vehicleDetailShape, { loose: true }),
  search_vehicles: resultOf({
    data: z.array(vehicleListRow),
    meta: vehicleSearchMeta,
  }),
  get_vehicle_history: resultOf({
    vehicle: z.object({
      id: idString,
      make: z.string(),
      model: z.string(),
      year: z.number().int(),
      plate: nullableString,
    }),
    pickerl_due: pickerlDueSchema,
    orders: z.object(keysetPageShape(orderHistoryRow)),
    inspections: z.object({
      data: z.array(
        z.object({
          id: idString,
          inspection_type: z.string(),
          inspected_on: isoDateOnly,
          plaketten_valid_until: yearMonth,
          station_name: nullableString,
        }),
      ),
      meta: z.object({ total: count }),
    }),
    documents: z.object(keysetPageShape(z.object(documentRowShape))),
  }),
  get_vehicle_context: resultOf({
    vehicle_id: idString,
    as_of: isoDateTime,
    disclaimer: nonEmptyString,
    site_id: nullableIdString,
    sections: z.object({
      identity: z
        .object({
          state: z.literal('ok'),
          data: z.object({
            vehicle: z.object({
              id: idString,
              make: z.string(),
              model: z.string(),
              year: z.number().int(),
              plate: nullableString,
              vin: nullableString,
              first_registration_date: isoDateOnly.nullable(),
            }),
            pickerl_due: pickerlDueSchema,
          }),
        })
        .optional(),
      parties: z
        .object({
          state: z.literal('ok'),
          data: z.object({
            parties: z.array(
              z.object({
                id: idString,
                role: z.string(),
                customer_id: idString,
                customer_name: z.string(),
                valid_from: isoDateOnly.nullable(),
                valid_to: isoDateOnly.nullable(),
                source: z.string(),
              }),
            ),
          }),
        })
        .optional(),
      due_dates: z
        .object({
          state: z.literal('ok'),
          data: z.object({
            pickerl_due: pickerlDueSchema,
            open_service_due_total: count,
            open_service_due: z.array(
              z.object({
                id: idString,
                title: z.string(),
                due_date: isoDateOnly.nullable(),
                due_mileage: count.nullable(),
                external_ref: nullableString,
                source: z.string(),
              }),
            ),
          }),
        })
        .optional(),
      notices: z
        .object({
          state: z.literal('ok'),
          data: z.object({
            open_notices_total: count,
            notices: z.array(
              z.object({
                id: idString,
                type: z.string(),
                title: z.string(),
                body: nullableString,
                external_ref: nullableString,
                due_date: isoDateOnly.nullable(),
                source: z.string(),
                workshop_order_id: idString.nullable(),
              }),
            ),
          }),
        })
        .optional(),
      open_workshop: z
        .union([
          z.object({
            state: z.literal('ok'),
            data: z.array(
              z.object({
                id: idString,
                number: nonEmptyString,
                status: z.string(),
                opened_at: isoDateTime,
                workshop_order_ref: idString,
              }),
            ),
            meta: totalCursorMeta,
            truncated: z.boolean().optional(),
            incomplete: z.boolean().optional(),
          }),
          z.object({
            state: z.literal('unavailable'),
            reason: z.literal('active_site_required'),
            message: nonEmptyString,
          }),
        ])
        .optional(),
      inspections: z
        .object({
          state: z.literal('ok'),
          data: z.array(vehicleContextInspectionRow),
          meta: totalCursorMeta,
          truncated: z.boolean().optional(),
          incomplete: z.boolean().optional(),
        })
        .optional(),
      documents: z
        .union([
          z.object({
            state: z.literal('ok'),
            data: z.array(z.object(documentRowShape)),
            meta: totalCursorMeta,
            truncated: z.boolean().optional(),
            incomplete: z.boolean().optional(),
          }),
          z.object({
            state: z.literal('unavailable'),
            reason: z.literal('active_site_required'),
            message: nonEmptyString,
          }),
        ])
        .optional(),
      warranty_claims: z
        .union([
          z.object({
            state: z.literal('ok'),
            data: z.array(
              z.object({
                id: idString,
                workshop_order_id: idString,
                type: z.string(),
                status: z.string(),
                claimed_amount_net: nullableDecimalString,
                external_reference: nullableString,
                created_at: isoDateTime,
                workshop_order_ref: idString,
              }),
            ),
            meta: totalCursorMeta,
            truncated: z.boolean().optional(),
            incomplete: z.boolean().optional(),
          }),
          z.object({
            state: z.literal('unavailable'),
            reason: z.literal('active_site_required'),
            message: nonEmptyString,
          }),
        ])
        .optional(),
      warranty_periods: z
        .union([
          z.object({
            state: z.literal('ok'),
            data: z.array(vehicleContextWarrantyPeriodRow),
            meta: totalCursorMeta,
            truncated: z.boolean().optional(),
            incomplete: z.boolean().optional(),
          }),
          z.object({
            state: z.literal('unavailable'),
            reason: z.literal('active_site_required'),
            message: nonEmptyString,
          }),
        ])
        .optional(),
    }),
  }),
  list_pickerl_due: resultOf({
    window_days: z.union([z.literal(30), z.literal(60), z.literal(90)]),
    data: z.array(pickerlDueRow),
    meta: totalCursorMeta,
  }),
  get_nova_preview: resultOf({
    vehicle_id: idString,
    net_price_eur: decimalString,
    nova_eur: decimalString,
    rate_percent: z.number(),
    effective_co2_g_km: z.number(),
    tariff_version_id: nonEmptyString,
    applied_rule_ids: z.array(z.string()),
    warnings: z.array(z.string()),
    has_unverified_rules: z.boolean(),
    note: nonEmptyString,
  }),
  get_vehicle_listing_status: resultOf({
    vehicle_id: idString,
    listings: z.array(
      z.object({
        listing_id: idString,
        listing_ref: nonEmptyString,
        stock_purchase_id: idString,
        site_id: idString,
        revision: count,
        channels: z.array(
          z.object({
            platform: z.enum(VehicleListingPlatform),
            desired_state: z.enum(VehicleListingDesiredState),
            export_state: z.enum(VehicleListingExportState),
            remote_state: z.enum(VehicleListingRemoteState),
            serializer_profile: nonEmptyString,
            last_export_at: nullableIsoDateTime,
            removal_revision: count,
          }),
        ),
      }),
    ),
  }),
};

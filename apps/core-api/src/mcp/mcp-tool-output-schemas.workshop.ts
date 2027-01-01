import {
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  LoanerVehicleStatus,
  WorkshopOrderStatus,
  WorkshopEstimateStatus,
  WorkshopTaskStatus,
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
  camelOffsetMeta,
  offsetPageShape,
  resultOf,
  vehicleLinkRow,
} from './mcp-tool-output-schemas.shared.js';

const workshopOrderShape = {
  id: idString,
  site_id: nullableIdString,
  order_number: nonEmptyString,
  status: z.enum(WorkshopOrderStatus),
  purpose: z.enum(WorkshopOrderPurpose),
  customer_id: nullableIdString,
  bill_to_customer_id: nullableIdString.optional(),
  vehicle_id: idString,
  staging_location_id: nullableIdString,
  mechanic_id: nullableIdString,
  service_advisor_id: nullableIdString.optional(),
  service_advisor_name: nullableString.optional(),
  service_advisor_active: z.boolean().nullable().optional(),
  bay_id: nullableIdString,
  odometer: count.nullable(),
  fuel_level: count.nullable(),
  reported_issue: nullableString,
  notes: nullableString,
  scheduled_start_at: nullableIsoDateTime,
  scheduled_end_at: nullableIsoDateTime,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  invoice: z
    .object({ id: idString, invoice_number: nullableString })
    .nullable()
    .optional(),
  vehicle: vehicleLinkRow,
  tasks: z.array(z.looseObject({ id: idString })),
  estimate: z
    .object({
      number: nonEmptyString,
      version: count,
      status: z.enum([
        WorkshopEstimateStatus.DRAFT,
        WorkshopEstimateStatus.SENT,
        WorkshopEstimateStatus.APPROVED,
        WorkshopEstimateStatus.DECLINED,
        WorkshopEstimateStatus.EXPIRED,
      ]),
      sent_at: nullableIsoDateTime,
      valid_until: nullableIsoDateTime,
      total_gross: nullableDecimalString,
    })
    .nullable()
    .optional(),
};

const workshopLaborSummaryLine = z.object({
  id: idString,
  task_id: idString,
  revenue: decimalString,
  cost: nullableDecimalString,
  margin: nullableDecimalString,
  efficiency: nullableDecimalString,
});

const workshopLaborSummary = z.object({
  line_items: z.array(workshopLaborSummaryLine),
  totals: z.object({
    revenue: decimalString,
    cost: nullableDecimalString,
    margin: nullableDecimalString,
    margin_percent: nullableDecimalString,
    standard_hours: decimalString,
    actual_hours: decimalString,
    efficiency: nullableDecimalString,
  }),
  has_cost_data: z.boolean(),
});

/** Detail read: the order plus its labor margin and efficiency (AUT-40). */
const workshopOrderDetailShape = {
  ...workshopOrderShape,
  labor_summary: workshopLaborSummary,
};

const workshopSlotRow = z.object({
  bay_id: idString,
  start_at: isoDateTime,
  end_at: isoDateTime,
});

const availableLoanerRow = z.object({
  loaner_vehicle_id: idString,
  vehicle_id: idString,
  display_name: nonEmptyString,
  status: z.enum(LoanerVehicleStatus),
});

const availabilityEnvelope = {
  site_id: idString,
  timezone: nonEmptyString,
  from: isoDateTime,
  to: isoDateTime,
  availability_note: nonEmptyString,
  data: z.array(z.unknown()),
  meta: totalCursorMeta,
};

const workshopTaskRow = z.object({
  id: idString,
  line_items: z.array(
    z.object({
      catalog_item_id: nullableIdString,
      description: z.string(),
      id: idString,
      item_no: z.string(),
      quantity: decimalString,
      type: z.enum(WorkshopLineItemType),
      unit_price: decimalString,
    }),
  ),
  line_items_version: count,
  status: z.enum(WorkshopTaskStatus),
  title: z.string(),
  workshop_order_id: idString,
});

const bayRow = z.object({
  id: idString,
  name: z.string(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
});

export const mcpWorkshopOutputSchemas = {
  list_workshop_orders: resultOf({
    data: z.array(z.looseObject(workshopOrderShape)),
    meta: camelOffsetMeta,
  }),
  get_workshop_order: resultOf(workshopOrderDetailShape, { loose: true }),
  list_bays: resultOf(offsetPageShape(bayRow)),
  list_workshop_tasks: resultOf(offsetPageShape(workshopTaskRow)),
  list_workshop_slots: resultOf({
    ...availabilityEnvelope,
    duration_minutes: z.number().int().min(1),
    slot_minutes: z.number().int().min(1),
    data: z.array(workshopSlotRow),
  }),
  list_available_loaners: resultOf({
    ...availabilityEnvelope,
    as_of: isoDateTime,
    data: z.array(availableLoanerRow),
  }),
  get_workshop_kpi_report: resultOf({
    site_id: idString,
    period: z.object({
      from: isoDateOnly,
      to: isoDateOnly,
      timezone: nonEmptyString,
    }),
    utilisation_percent: nullableDecimalString,
    productivity_percent: nullableDecimalString,
    revenue_per_order: nullableDecimalString,
    closed_orders: count,
    net_revenue: decimalString,
    figures_hidden: z.boolean(),
    labor_net_revenue: nullableDecimalString,
    parts_net_revenue: nullableDecimalString,
    available_hours: nullableDecimalString,
    clocked_hours: nullableDecimalString,
    sold_hours: nullableDecimalString,
    open_labor_entry_count: count,
    unassigned_mechanic_count: count,
    // Absent without stock.cost.read.
    parts_turnover: z
      .object({
        issued_cost: decimalString,
        average_stock_value: nullableDecimalString,
        turnover: nullableDecimalString,
        unvalued_stock_item_count: count,
      })
      .optional(),
  }),
};

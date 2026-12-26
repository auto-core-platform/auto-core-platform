import {
  ImportRowAction,
  WorkshopOrderStatus,
  type Customer,
  type CustomerBlockLevel,
} from '@prisma/client';
import { isCustomerBlockedForAction } from '../customer/customer-block.helpers.js';
import {
  collectOrderCustomerMissingFields,
  CUSTOMER_IDENTITY_INCOMPLETE_CODE,
} from '../customer/customer-order-identity.js';
import { liveOrderSharesDay } from '../workshop/workshop-intake-scheduled.helpers.js';
import {
  CANONICAL_ROW_ISSUE_CODES,
  duplicateExternalIdIssue,
  errorRow,
} from './canonical-csv-cell.util.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  type OpenOrderPayload,
  type OpenOrderRow,
} from './open-workshop-order-import.types.js';
import { planOrderDates } from './open-workshop-order-import.dates.js';
import {
  inferredPayerWarnings,
  type StoredPayers,
} from './open-workshop-order-import.inferred-payer.js';

type OrderCustomer = Pick<
  Customer,
  | 'id'
  | 'type'
  | 'company_name'
  | 'first_name'
  | 'last_name'
  | 'address_street'
  | 'address_zip'
  | 'address_city'
  | 'address_country'
> & {
  block_level: CustomerBlockLevel;
  default_bill_to_customer_id?: string | null;
};

type OrderVehicle = { id: string; vin: string | null; mileage: number | null };
type OrderSite = { id: string; is_active: boolean; timezone: string };

/** An order that keeps its vehicle busy: stored in ACP, or planned by an earlier row of the file. */
export type LiveOrder = {
  /** Empty for an order of the file, which ACP does not have yet. */
  id: string;
  site_id: string | null;
  order_number: string;
  status: WorkshopOrderStatus;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
  from_file: boolean;
  /** Imported before, and none of its lines came in. */
  empty_import: boolean;
};

export type OrderPlanContext = {
  options: ImportJobOptions;
  orderIds: Map<string, string>;
  /** External ids of imported orders that were cancelled in ACP since. */
  cancelledOrders: Set<string>;
  customers: Map<string, OrderCustomer>;
  vehicles: Map<string, OrderVehicle>;
  sites: Map<string, OrderSite>;
  /** Live orders by vehicle id; planning adds the orders of the file. */
  liveOrders: Map<string, LiveOrder[]>;
  storedPayers: StoredPayers;
  seenExternalIds: Map<string, number>;
};

type References = {
  customer?: OrderCustomer;
  billTo?: OrderCustomer;
  vehicle?: OrderVehicle;
  site?: OrderSite;
};

const normalizeVin = (vin: string) =>
  vin.replace(/[^0-9a-z]/gi, '').toUpperCase();

export function skipRow(
  rowNo: number,
  row: { external_id: string },
  warnings: ImportRowIssue[],
  extra: { entityId?: string; excluded?: true } = {},
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.SKIP,
    entity_id: extra.entityId ?? null,
    errors: [],
    warnings,
    normalized: extra.excluded ? { ...row, excluded: true } : { ...row },
  };
}

/** An imported order belongs to the workshop from then on; a later file never changes it. */
export function existingRow(
  rowNo: number,
  row: { external_id: string },
  entityId: string,
  options: ImportJobOptions,
): DryRunRowResult {
  const warnings = options.update_existing
    ? [
        {
          code: OPEN_ORDER_ISSUES.NOT_UPDATED,
          message: 'Already imported; an import does not change open orders',
        },
      ]
    : [];
  return skipRow(rowNo, row, warnings, { entityId });
}

/** Orders the import leaves out on purpose. Their tasks and lines are left out with them. */
function exclusionOf(
  row: OpenOrderRow,
  options: ImportJobOptions,
): ImportRowIssue | null {
  if (row.partially_invoiced) {
    return {
      code: OPEN_ORDER_ISSUES.PARTIALLY_INVOICED,
      message: 'Partly invoiced before; finish the order in the old system',
      params: { orderNumber: row.original_order_no },
    };
  }
  if (row.kind !== 'QUOTE') return null;
  const from = options.open_order_quotes_from;
  const wanted =
    options.open_order_quotes === 'draft_estimate' &&
    (!from || row.original_order_date >= from);
  return wanted
    ? null
    : {
        code: OPEN_ORDER_ISSUES.QUOTE_SKIPPED,
        message: 'Quote not taken over with the chosen options',
        params: { orderNumber: row.original_order_no },
      };
}

const missing = (code: string, field: string): ImportRowIssue => ({
  code,
  message: `${field} is empty; the order needs one`,
  field,
});

function customerIssues(
  field: 'customer_external_id' | 'bill_to_external_id',
  externalId: string,
  customer: OrderCustomer | undefined,
): ImportRowIssue[] {
  if (externalId === '') {
    return [missing(OPEN_ORDER_ISSUES.CUSTOMER_MISSING, field)];
  }
  if (!customer) {
    return [
      {
        code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_CUSTOMER,
        message: `${field} does not match an imported customer`,
        field,
      },
    ];
  }
  // AUT-4624: as with an order entered by hand, a full block of the customer or the bill-to stops the order.
  return isCustomerBlockedForAction(customer.block_level, 'ORDERS')
    ? [
        {
          code: 'CUSTOMER_BLOCKED_ORDERS',
          message: 'Customer is blocked for new orders',
          field,
        },
      ]
    : [];
}

function vehicleIssues(
  row: OpenOrderRow,
  vehicle: OrderVehicle | undefined,
): ImportRowIssue[] {
  if (row.vehicle_external_id === '') {
    return [missing(OPEN_ORDER_ISSUES.VEHICLE_MISSING, 'vehicle_external_id')];
  }
  if (!vehicle) {
    return [
      {
        code: CANONICAL_ROW_ISSUE_CODES.UNKNOWN_VEHICLE,
        message: 'vehicle_external_id does not match an imported vehicle',
        field: 'vehicle_external_id',
      },
    ];
  }
  const differs =
    row.vin_snapshot !== null &&
    vehicle.vin !== null &&
    normalizeVin(row.vin_snapshot) !== normalizeVin(vehicle.vin);
  return differs
    ? [
        {
          code: OPEN_ORDER_ISSUES.VIN_MISMATCH,
          message: 'vin_snapshot differs from the VIN of the vehicle',
          field: 'vin_snapshot',
        },
      ]
    : [];
}

function referenceIssues(row: OpenOrderRow, refs: References) {
  const issues = [
    ...customerIssues(
      'customer_external_id',
      row.customer_external_id,
      refs.customer,
    ),
    ...(row.bill_to_external_id
      ? customerIssues(
          'bill_to_external_id',
          row.bill_to_external_id,
          refs.billTo,
        )
      : []),
    ...vehicleIssues(row, refs.vehicle),
  ];
  if (!refs.site?.is_active) {
    issues.push({
      code: OPEN_ORDER_ISSUES.SITE_UNKNOWN,
      message: 'site_code does not match an active site',
      field: 'site_code',
    });
  }
  return issues;
}

/** Data that lets the order in but would stop its invoice later. */
function invoicingWarnings(refs: References): ImportRowIssue[] {
  const parties: Array<[string, OrderCustomer | undefined]> = [
    ['customer_external_id', refs.customer],
    [
      'bill_to_external_id',
      // The same customer twice is one problem, not two.
      refs.billTo?.id === refs.customer?.id ? undefined : refs.billTo,
    ],
  ];
  return parties.flatMap(([field, customer]) => {
    if (!customer) return [];
    const warnings: ImportRowIssue[] = [];
    if (collectOrderCustomerMissingFields(customer).length > 0) {
      warnings.push({
        code: CUSTOMER_IDENTITY_INCOMPLETE_CODE,
        message: 'Name or address is incomplete; needed for the invoice',
        field,
      });
    }
    if (isCustomerBlockedForAction(customer.block_level, 'INVOICING')) {
      warnings.push({
        code: 'CUSTOMER_BLOCKED_INVOICING',
        message: 'Customer is blocked for invoicing',
        field,
      });
    }
    return warnings;
  });
}

/**
 * The live orders next to this one, by the rules of a new order in ACP: a job in the workshop ignores later
 * appointments, an appointment only meets a live order on the same day.
 */
function findLiveClashes(
  payload: OpenOrderPayload,
  site: OrderSite,
  ctx: OrderPlanContext,
): LiveOrder[] {
  const live = (ctx.liveOrders.get(payload.vehicle_id) ?? []).filter(
    (order) => order.site_id === site.id,
  );
  if (payload.kind !== 'SCHEDULED') {
    return live.filter(
      (order) => order.status !== WorkshopOrderStatus.SCHEDULED,
    );
  }
  const window = {
    start: new Date(payload.planned_start_at ?? 0),
    end: new Date(payload.planned_end_at ?? 0),
  };
  return live.filter((order) =>
    liveOrderSharesDay(order, window, site.timezone),
  );
}

export function clashIssue(
  clash: Pick<LiveOrder, 'order_number' | 'from_file' | 'empty_import'>,
): ImportRowIssue {
  if (clash.empty_import) {
    return {
      code: OPEN_ORDER_ISSUES.VEHICLE_HAS_EMPTY_ORDER,
      message: `Vehicle already has open order ${clash.order_number}, which was imported without lines`,
      field: 'vehicle_external_id',
      params: { orderNumber: clash.order_number },
    };
  }
  return {
    code: clash.from_file
      ? OPEN_ORDER_ISSUES.SECOND_ORDER
      : 'VEHICLE_HAS_ACTIVE_ORDER',
    message: `Vehicle already has open order ${clash.order_number}`,
    field: 'vehicle_external_id',
    params: { orderNumber: clash.order_number },
  };
}

function rememberLiveOrder(payload: OpenOrderPayload, ctx: OrderPlanContext) {
  const toDate = (value: string | null) => (value ? new Date(value) : null);
  const live = ctx.liveOrders.get(payload.vehicle_id) ?? [];
  live.push({
    id: '',
    site_id: payload.site_id,
    order_number: payload.original_order_no,
    status:
      payload.kind === 'SCHEDULED'
        ? WorkshopOrderStatus.SCHEDULED
        : WorkshopOrderStatus.INTAKE,
    scheduled_start_at: toDate(payload.planned_start_at),
    scheduled_end_at: toDate(payload.planned_end_at),
    from_file: true,
    empty_import: false,
  });
  ctx.liveOrders.set(payload.vehicle_id, live);
}

/**
 * Only a job already in the workshop has intake values: missing km fall back to the vehicle record, else stay
 * "not captured"; missing fuel always stays so. An appointment or quote gets them at the real intake.
 */
function intakeValues(row: OpenOrderRow, vehicle: OrderVehicle) {
  const inWorkshop = row.kind === 'ORDER';
  const absent = ['odometer', 'fuel_level'].filter(
    (field) => row[field as 'odometer' | 'fuel_level'] === null,
  );
  const warnings: ImportRowIssue[] =
    absent.length > 0 && inWorkshop
      ? [
          {
            code: OPEN_ORDER_ISSUES.INTAKE_VALUES_MISSING,
            message: `No value for ${absent.join(' and ')}; check at the vehicle`,
            field: absent[0],
          },
        ]
      : [];
  return {
    odometer: row.odometer ?? (inWorkshop ? vehicle.mileage : null),
    odometer_supplied: row.odometer !== null,
    warnings,
  };
}

function planNewOrder(
  rowNo: number,
  row: OpenOrderRow,
  ctx: OrderPlanContext,
): DryRunRowResult {
  const refs: References = {
    customer: ctx.customers.get(row.customer_external_id),
    billTo: ctx.customers.get(row.bill_to_external_id ?? ''),
    vehicle: ctx.vehicles.get(row.vehicle_external_id),
    site: ctx.sites.get(row.site_code),
  };
  const dates = planOrderDates(row);
  const errors = [...referenceIssues(row, refs), ...dates.errors];
  const fail = (): DryRunRowResult => ({
    ...errorRow(rowNo, row.external_id, errors),
    // Kept, so a batched dry run still plans all orders of one vehicle together.
    normalized: { ...row },
  });
  const { customer, billTo, vehicle, site } = refs;
  if (errors.length > 0 || !customer || !vehicle || !site) return fail();

  const intake = intakeValues(row, vehicle);
  const payload: OpenOrderPayload = {
    ...row,
    planned_start_at: dates.start,
    planned_end_at: dates.end,
    site_id: site.id,
    customer_id: customer.id,
    bill_to_customer_id: billTo && billTo.id !== customer.id ? billTo.id : null,
    vehicle_id: vehicle.id,
    odometer: intake.odometer,
    odometer_supplied: intake.odometer_supplied,
  };
  // AUT-4395: a second open order is taken over as it is; the preview names the other one, applying confirms it.
  const clashes = findLiveClashes(payload, site, ctx);
  payload.accepted_order_ids = clashes.flatMap(({ id }) => (id ? [id] : []));
  rememberLiveOrder(payload, ctx);
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: [
      ...clashes.map(clashIssue),
      ...dates.warnings,
      ...intake.warnings,
      ...invoicingWarnings(refs),
      ...(row.bill_to_external_id
        ? []
        : inferredPayerWarnings(ctx.storedPayers, vehicle.id, customer)),
    ],
    normalized: payload,
  };
}

/** An imported order stays as it is. What changed since on either side is said, because nobody would look for it. */
function importedOrderRow(
  rowNo: number,
  row: OpenOrderRow,
  entityId: string,
  ctx: OrderPlanContext,
): DryRunRowResult {
  const result = existingRow(rowNo, row, entityId, ctx.options);
  const params = { orderNumber: row.original_order_no };
  if (row.partially_invoiced) {
    result.warnings.push({
      code: OPEN_ORDER_ISSUES.INVOICED_AFTER_IMPORT,
      message: 'Partly invoiced in the old system after it was imported',
      field: 'partially_invoiced',
      params,
    });
  }
  if (ctx.cancelledOrders.has(row.external_id)) {
    result.warnings.push({
      code: OPEN_ORDER_ISSUES.CANCELLED_IN_ACP,
      message: 'The imported order was cancelled in ACP and stays cancelled',
      params,
    });
  }
  return result;
}

/** Plans a new order in place of the imported one that was cancelled in ACP. */
function planOrderAgain(
  rowNo: number,
  row: OpenOrderRow,
  cancelledId: string,
  ctx: OrderPlanContext,
): DryRunRowResult {
  const planned = planNewOrder(rowNo, row, ctx);
  if (planned.action !== ImportRowAction.CREATE) return planned;
  return {
    ...planned,
    warnings: [
      ...planned.warnings,
      {
        code: OPEN_ORDER_ISSUES.IMPORTED_AGAIN,
        message: 'Imported again as a new order; the cancelled one stays',
        params: { orderNumber: row.original_order_no },
      },
    ],
    normalized: { ...planned.normalized, replaces_entity_id: cancelledId },
  };
}

/**
 * When the file has an open order and a quote for one vehicle, the quote is planned after the orders, so the
 * warning about the second order stands on the quote. Everything else stays in file order, because apply writes the rows in that order.
 */
export function quotesAfterOrders<
  T extends Pick<OpenOrderRow, 'kind' | 'vehicle_external_id'>,
>(rows: readonly T[]): T[] {
  const lastOrder = new Map<string, number>();
  rows.forEach((row, index) => {
    if (row.kind === 'ORDER') lastOrder.set(row.vehicle_external_id, index);
  });
  return rows
    .map((row, index) => {
      const order = lastOrder.get(row.vehicle_external_id) ?? index;
      const behind = row.kind === 'QUOTE' && order > index;
      return { row, place: behind ? order + 0.5 : index };
    })
    .sort((a, b) => a.place - b.place)
    .map(({ row }) => row);
}

/** Plans one open_orders.csv row: take over, leave out with a reason, or refuse with a code. */
export function planOpenOrderRow(
  rowNo: number,
  row: OpenOrderRow,
  ctx: OrderPlanContext,
): DryRunRowResult {
  const duplicate = duplicateExternalIdIssue(
    ctx.seenExternalIds,
    row.external_id,
    rowNo,
  );
  if (duplicate) return errorRow(rowNo, row.external_id, [duplicate]);
  const existing = ctx.orderIds.get(row.external_id);
  const again =
    ctx.options.open_order_reimport_cancelled === true &&
    ctx.cancelledOrders.has(row.external_id);
  if (existing && !again) return importedOrderRow(rowNo, row, existing, ctx);
  const exclusion = exclusionOf(row, ctx.options);
  if (exclusion) return skipRow(rowNo, row, [exclusion], { excluded: true });
  return existing
    ? planOrderAgain(rowNo, row, existing, ctx)
    : planNewOrder(rowNo, row, ctx);
}

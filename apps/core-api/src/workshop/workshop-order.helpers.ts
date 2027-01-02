import { BadRequestException } from '@nestjs/common';
import { withCanonicalPhones } from '../customer/customer-phones.js';
import { deviatingRequester } from '../online-booking/online-booking-requester.js';
import {
  CostBearer,
  CreditNoteStatus,
  InvoiceStatus,
  LegalEntityCountry,
  PartsReservationStatus,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { invoicesOfCurrentRound } from '../invoices/invoice-billing-rounds.helpers.js';
import {
  listBlockingPartLineIds,
  type BlockingPartReservationInput,
} from '../parts-requisition/parts-requisition.helpers.js';
import { mapWorkshopOrderLoanerBookingSummary } from '../loaner-vehicles/loaner.mapper.js';
import {
  lineTaxResponseFields,
  orderTaxRateFields,
} from './workshop-line-tax-rate.helpers.js';
import { deductionResponseFields } from './workshop-deduction-line.js';
import {
  coreLineResponseFields,
  orderCoreLineFields,
} from './workshop-core-lines.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import {
  WORKSHOP_ORDER_ALREADY_INVOICED_MESSAGE,
  workshopOrderAlreadyInvoiced,
} from '../common/errors/invoice-state-errors.js';
import { linePriceResponseFields } from './workshop-line-pricing.js';
import { lineMarkResponseFields } from './workshop-line-mark-fields.js';
import { discountedLineNet } from '../invoices/line-net.js';

export type WorkshopOrderWithTasks = Prisma.WorkshopOrderGetPayload<{
  include: {
    customer: true;
    vehicle: true;
    tasks: {
      include: {
        line_items: true;
      };
    };
  };
}>;

/** AUT-640: select of the invoices of a workshop order (one per cost bearer and payer). */
export const ORDER_INVOICE_SUMMARY_SELECT = {
  id: true,
  invoice_number: true,
  draft_number: true,
  status: true,
  cost_bearer: true,
  billing_round: true,
  fully_credited_at: true,
  credit_notes: {
    where: { status: CreditNoteStatus.FINALIZED },
    select: { id: true, credit_number: true },
    orderBy: { finalized_at: 'asc' },
  },
  items: { select: { workshop_task_line_item_id: true } },
} as const;

export type WorkshopOrderInvoiceSummary = {
  id: string;
  invoice_number: string | null;
  draft_number?: string;
  status?: InvoiceStatus;
  cost_bearer?: CostBearer;
  billing_round?: number;
  fully_credited_at?: Date | null;
  credit_notes?: Array<{ id: string; credit_number: string | null }>;
  items?: Array<{ workshop_task_line_item_id: string | null }>;
};

const billedLineIdsOf = (invoice: WorkshopOrderInvoiceSummary): string[] =>
  (invoice.items ?? []).flatMap(
    (item) => item.workshop_task_line_item_id ?? [],
  );

/** What the API says about an invoice of the order. */
function toInvoiceSummary(invoice: WorkshopOrderInvoiceSummary) {
  const summary = {
    ...invoice,
    creditNotes: invoice.credit_notes ?? [],
    line_item_ids: billedLineIdsOf(invoice),
  };
  delete summary.items;
  delete summary.credit_notes;
  return summary;
}

/**
 * Deprecated single `invoice` of the API: the customer invoice only (an active one first), never a warranty or goodwill
 * invoice. A fully credited one no longer counts (AUT-4049), nor does one of an earlier billing round while the
 * reopened order waits for its next invoice.
 */
export function pickCustomerInvoice(
  invoices: WorkshopOrderInvoiceSummary[] | undefined,
  order: { billing_round?: number; status?: WorkshopOrderStatus } = {},
): WorkshopOrderInvoiceSummary | null {
  const customerInvoices = (invoices ?? []).filter(
    (invoice) =>
      (invoice.cost_bearer ?? CostBearer.CUSTOMER) === CostBearer.CUSTOMER &&
      !invoice.fully_credited_at,
  );
  const current = invoicesOfCurrentRound({
    billing_round: order.billing_round,
    invoices: customerInvoices,
  });
  const candidates =
    current.length === 0 && order.status === WorkshopOrderStatus.INVOICED
      ? customerInvoices
      : current;
  return (
    candidates.find((invoice) => invoice.status !== InvoiceStatus.CANCELLED) ??
    candidates[0] ??
    null
  );
}

/** The order's invoice fields: the customer invoice, all invoices, and the lines an earlier round already billed. */
function invoiceFields(order: {
  billing_round?: number;
  status: WorkshopOrderStatus;
  invoices?: WorkshopOrderInvoiceSummary[];
}) {
  const invoices = order.invoices ?? [];
  const current = pickCustomerInvoice(invoices, order);
  const earlier = invoices.filter(
    (invoice) =>
      !invoice.fully_credited_at &&
      (invoice.billing_round ?? 0) < (order.billing_round ?? 0),
  );
  return {
    invoice: current ? toInvoiceSummary(current) : null,
    invoices: invoices.map(toInvoiceSummary),
    billedLineItemIds: earlier.flatMap(billedLineIdsOf),
  };
}

export type WorkshopOrderWithRelations = WorkshopOrderWithTasks & {
  site?: {
    legal_entity: {
      country_iso: LegalEntityCountry;
      at_core_value_taxation?: boolean;
    } | null;
  } | null;
  online_booking_request?: {
    createdAt: Date;
    message: string | null;
    vehicle_label: string | null;
    customer_name: string;
    phone: string | null;
    email_normalized: string;
    appointment_type: { name: string };
  } | null;
  invoices?: WorkshopOrderInvoiceSummary[];
  stagingLocation?: { code: string | null } | null;
  service_advisor?: { name: string; is_active: boolean } | null;
  loaner_bookings?: Prisma.LoanerBookingGetPayload<{
    include: {
      loaner_vehicle: {
        include: {
          vehicle: { select: { make: true; model: true; plate: true } };
        };
      };
    };
  }>[];
};

export function deriveOrderStatus(
  taskStatuses: WorkshopTaskStatus[],
  currentStatus?: WorkshopOrderStatus,
) {
  // A planned appointment stays SCHEDULED until the vehicle is accepted or work starts.
  if (
    currentStatus === WorkshopOrderStatus.SCHEDULED &&
    taskStatuses.every((status) => status === WorkshopTaskStatus.NOT_STARTED)
  ) {
    return WorkshopOrderStatus.SCHEDULED;
  }
  if (taskStatuses.length === 0) return WorkshopOrderStatus.INTAKE;
  if (taskStatuses.every((status) => status === WorkshopTaskStatus.DONE)) {
    return WorkshopOrderStatus.COMPLETED;
  }
  if (
    taskStatuses.every((status) => status === WorkshopTaskStatus.NOT_STARTED)
  ) {
    return WorkshopOrderStatus.INTAKE;
  }
  return WorkshopOrderStatus.IN_PROGRESS;
}

export const ORDER_INVOICED_MESSAGE = WORKSHOP_ORDER_ALREADY_INVOICED_MESSAGE;
export const ORDER_CANCELLED_MESSAGE = 'Workshop order is cancelled';
export const STOCK_PREP_LOCKED_MESSAGE =
  'Completed stock-prep orders cannot be edited';

export function assertOrderEditable(order: {
  status: WorkshopOrderStatus;
  purpose?: WorkshopOrderPurpose | null;
}) {
  if (order.status === WorkshopOrderStatus.INVOICED) {
    throw workshopOrderAlreadyInvoiced();
  }
  if (order.status === WorkshopOrderStatus.CANCELLED) {
    throw new BadRequestException({
      code: 'WORKSHOP_ORDER_CANCELLED',
      message: ORDER_CANCELLED_MESSAGE,
    });
  }
  if (
    order.purpose === WorkshopOrderPurpose.STOCK_PREP &&
    order.status === WorkshopOrderStatus.COMPLETED
  ) {
    throw new BadRequestException({
      code: 'WORKSHOP_STOCK_PREP_COMPLETED',
      message: STOCK_PREP_LOCKED_MESSAGE,
    });
  }
}

/** False once the order's texts are locked: invoiced, cancelled or a completed stock-prep order. */
export function isOrderEditable(
  order: Parameters<typeof assertOrderEditable>[0],
): boolean {
  try {
    assertOrderEditable(order);
    return true;
  } catch {
    return false;
  }
}

type LineWithReservations = {
  parts_reservations?: (BlockingPartReservationInput & {
    quantity_consumed: Prisma.Decimal;
    location_id?: string | null;
    location?: { id: string; name: string; code: string | null } | null;
    quantity_received?: Prisma.Decimal;
    purchase_order_item_id?: string | null;
    detached_at?: Date | null;
  })[];
};

/** Order detail also loads cancelled slices with issued parts (AUT-4827); only their issued quantity counts. */
const isLiveReservation = (reservation: {
  status: PartsReservationStatus;
}): boolean => reservation.status !== PartsReservationStatus.CANCELLED;

/** AUT-3125: still on order for this line; removing the line detaches it from the purchase order. */
function onOrderQuantityField(line: LineWithReservations) {
  const onOrder = (line.parts_reservations ?? [])
    .filter(isLiveReservation)
    .reduce(
      (sum, reservation) =>
        reservation.purchase_order_item_id &&
        !reservation.detached_at &&
        reservation.status !== PartsReservationStatus.FULFILLED
          ? sum.add(
              Prisma.Decimal.max(
                new Prisma.Decimal(reservation.quantity).sub(
                  reservation.quantity_received ?? 0,
                ),
                0,
              ),
            )
          : sum,
      new Prisma.Decimal(0),
    );
  return onOrder.gt(0) ? { onOrderQty: onOrder.toNumber() } : {};
}

type LineWithCatalogItem = {
  catalog_item?: {
    ean: string | null;
    oem_normalized?: string[];
    unit: string;
    cost_price?: Prisma.Decimal | null;
  } | null;
};

/**
 * AUT-4066: the line is priced under its purchase price. Only the flag leaves the server, never the price.
 * A price of 0 is left to the "without price" hint.
 */
function belowCostField(
  line: LineWithCatalogItem & {
    quantity: Prisma.Decimal | number;
    unit_price: Prisma.Decimal | number;
    cost_price_est?: Prisma.Decimal | null;
    line_discount_type?: DiscountType | null;
    line_discount_value?: Prisma.Decimal | number | null;
  },
) {
  const cost = line.catalog_item?.cost_price ?? line.cost_price_est;
  const price = new Prisma.Decimal(line.unit_price);
  // The line discount (AUT-4354, AUT-3889) counts: what is billed per unit is compared with the cost.
  const quantity = new Prisma.Decimal(line.quantity);
  const discounted = discountedLineNet({
    ...line,
    line_discount_type: line.line_discount_type ?? DiscountType.PERCENTAGE,
  });
  const net = quantity.gt(0) ? discounted.div(quantity) : price;
  return cost != null && price.gt(0) && net.lt(cost) ? { belowCost: true } : {};
}

/** AUT-2052/2057/4097: EAN, OE codes and unit of the linked catalog item (order detail only), for scan matching and pick quantities. */
function catalogItemFields(line: LineWithCatalogItem) {
  return line.catalog_item
    ? {
        ean: line.catalog_item.ean,
        unit: line.catalog_item.unit,
        // Left out of the JSON for an article without OE numbers.
        oemCodes: line.catalog_item.oem_normalized?.length
          ? line.catalog_item.oem_normalized
          : undefined,
      }
    : {};
}

/**
 * AUT-2404: whether the line keeps its task from being completed. Same predicate as the server gate
 * (`listBlockingPartLineIds`), so the dialog and the 409 never disagree. Only for part lines with loaded reservations.
 */
/** AUT-4089: only excluded lines carry the field. */
function pickExclusionField(line: { pick_excluded?: boolean }) {
  return line.pick_excluded ? { pickExcluded: true } : {};
}

function blocksCompletionField(
  line: LineWithReservations & {
    id: string;
    type: WorkshopLineItemType;
    catalog_item_id: string | null;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
  },
) {
  if (!line.parts_reservations || line.type !== WorkshopLineItemType.PART) {
    return {};
  }
  return {
    blocksCompletion: listBlockingPartLineIds(
      [line],
      line.parts_reservations.filter(isLiveReservation),
    ).has(line.id),
  };
}

function formatOriginLocationLabel(
  location: { name: string; code: string | null } | null | undefined,
): string | null {
  if (!location) return null;
  return location.code ? `${location.code} — ${location.name}` : location.name;
}

/** AUT-2041 / AUT-3125: picked, staged, consumed quantities and origin bin when reservations were loaded. */
function pickedQuantityField(line: LineWithReservations) {
  if (!line.parts_reservations) return {};
  let picked = new Prisma.Decimal(0);
  let staged = new Prisma.Decimal(0);
  let consumed = new Prisma.Decimal(0);
  let returnLocationId: string | null = null;
  let returnLocationLabel: string | null = null;

  for (const reservation of line.parts_reservations) {
    const resStaged = isLiveReservation(reservation)
      ? new Prisma.Decimal(reservation.quantity_staged)
      : new Prisma.Decimal(0);
    const resConsumed = new Prisma.Decimal(reservation.quantity_consumed);
    picked = picked.add(resStaged).add(resConsumed);
    staged = staged.add(resStaged);
    consumed = consumed.add(resConsumed);
    if (!returnLocationId && resStaged.gt(0) && reservation.location_id) {
      returnLocationId = reservation.location_id;
      returnLocationLabel = formatOriginLocationLabel(reservation.location);
    }
  }

  return {
    pickedQty: picked.toNumber(),
    stagedQty: staged.toNumber(),
    consumedQty: consumed.toNumber(),
    returnLocationId,
    returnLocationLabel,
  };
}

/** A copy of the row without one of its columns. */
function omitColumn<T extends object>(row: T, column: string): T {
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => key !== column),
  ) as T;
}

/** AUT-4066: the raw line relation stays in the answer, without what the line cost to buy. */
function withoutPurchasePrice<L extends object>(line: L): L {
  const answer = omitColumn(
    omitColumn(line, 'cost_price_est'),
    'stock_prep_cost',
  ) as L & {
    catalog_item?: object | null;
  };
  if (!answer.catalog_item) return answer;
  return {
    ...answer,
    catalog_item: omitColumn(answer.catalog_item, 'cost_price'),
  };
}

/** AUT-3996: the loaner-fleet id of the order's car moves from the vehicle relation to the order. */
function vehicleFields(vehicle: WorkshopOrderWithRelations['vehicle']) {
  if (!vehicle) return { vehicle };
  const { loaner_fleet_entry, ...rest } = vehicle as typeof vehicle & {
    loaner_fleet_entry?: { id: string } | null;
  };
  return {
    ...(loaner_fleet_entry ? { loanerVehicleId: loaner_fleet_entry.id } : {}),
    vehicle: omitCustomFields(stripVehicleIdentityResolutionState(rest)),
  };
}

/**
 * AUT-4906: name and flag only when the relation was loaded; an order without an adviser answers null for both.
 * The written return type keeps the inferred order type below the size limit of TypeScript (TS7056).
 */
function serviceAdvisorFields(
  advisor: WorkshopOrderWithRelations['service_advisor'],
): {
  service_advisor_name?: string | null;
  service_advisor_active?: boolean | null;
} {
  if (advisor === undefined) return {};
  return {
    service_advisor_name: advisor?.name ?? null,
    service_advisor_active: advisor?.is_active ?? null,
  };
}

export function normalizeWorkshopOrder(order: WorkshopOrderWithRelations) {
  const {
    loaner_bookings,
    online_booking_request,
    site,
    // The raw snapshot repeats storage internals and old contact data; only the offer leaves the server.
    intake_snapshot,
    cancel_snapshot,
    mileage_before_intake,
    stagingLocation,
    service_advisor,
    ...rest
  } = order;
  void mileage_before_intake;
  return {
    // Storage internals of the payer approval PDF stay on the server; the name is enough to offer it.
    ...omitColumn(
      omitColumn(
        omitColumn(rest, 'payer_approval_document_bucket'),
        'payer_approval_document_key',
      ),
      'payer_approval_recorded_at',
    ),
    // AUT-4106: the job tote is named where staged parts are shown (order detail).
    ...(stagingLocation ? { stagingToteCode: stagingLocation.code } : {}),
    ...serviceAdvisorFields(service_advisor),
    intakeUndoOffered: Boolean(intake_snapshot),
    cancelReopenOffered: Boolean(cancel_snapshot),
    ...orderTaxRateFields(site),
    ...orderCoreLineFields({ ...order, site }),
    onlineBookingRequest: online_booking_request
      ? {
          receivedAt: online_booking_request.createdAt,
          appointmentTypeName: online_booking_request.appointment_type.name,
          message: online_booking_request.message,
          vehicleLabel: online_booking_request.vehicle_label,
          requester: deviatingRequester(online_booking_request, order.customer),
        }
      : null,
    ...invoiceFields(order),
    loanerBooking: mapWorkshopOrderLoanerBookingSummary(loaner_bookings ?? []),
    customer: order.customer
      ? withCanonicalPhones(omitCustomFields(order.customer))
      : order.customer,
    ...vehicleFields(order.vehicle),
    tasks:
      order.tasks?.map((task) => ({
        ...task,
        line_items: task.line_items?.map(withoutPurchasePrice),
        lineItemsVersion: task.line_items_version,
        done: task.status === WorkshopTaskStatus.DONE,
        lineItems:
          task.line_items?.map((line) => ({
            id: line.id,
            type: line.type,
            itemNo: line.item_no,
            description: line.description,
            requestedText: line.requested_text ?? null,
            ...pickExclusionField(line),
            replacesItemNo: line.replaces_item_no ?? null,
            replacementListPrice:
              line.replacement_list_price?.toString() ?? null,
            qty: Number(line.quantity),
            ...pickedQuantityField(line as LineWithReservations),
            ...onOrderQuantityField(line as LineWithReservations),
            ...blocksCompletionField(line),
            unitPrice: Number(line.unit_price),
            ...belowCostField(line),
            ...(line.gross_unit_price != null
              ? { grossUnitPrice: Number(line.gross_unit_price) }
              : {}),
            ...lineTaxResponseFields(line),
            ...coreLineResponseFields(line),
            ...linePriceResponseFields(line),
            catalogItemId: line.catalog_item_id,
            ...(line.standard_fee_auto ? { standardFeeAuto: true } : {}),
            ...(line.standard_fee_id
              ? { standardFeeId: line.standard_fee_id }
              : {}),
            ...deductionResponseFields(line),
            ...catalogItemFields(line as LineWithCatalogItem),
            partExecutionStatus: line.part_execution_status,
            laborOperationId: line.labor_operation_id,
            packageVersionId: line.package_version_id ?? null,
            packageGroupId: line.package_group_id ?? null,
            standardAw:
              line.standard_aw != null ? Number(line.standard_aw) : null,
            standardTimeSource: line.standard_time_source ?? null,
            isFixedPrice: line.is_fixed_price === true,
            ...lineMarkResponseFields(line),
            actualHours:
              line.actual_hours != null ? Number(line.actual_hours) : null,
            internalCostRate:
              line.internal_cost_rate != null
                ? Number(line.internal_cost_rate)
                : null,
            costBearer: line.cost_bearer ?? null,
            customerSharePct:
              line.customer_share_pct != null
                ? Number(line.customer_share_pct)
                : null,
          })) ?? [],
      })) ?? [],
  };
}

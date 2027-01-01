import { randomUUID } from 'node:crypto';
import { withAltteilVatLines, type AltteilContext } from './core-lines.js';
import { withoutLinesOfCancelledParts } from '../workshop/workshop-core-lines.js';
import { discountedLineNet } from './line-net.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CostBearer,
  DiscountType,
  InvoiceLineKind,
  PriceSource,
  InvoiceStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  isTaskBlockedByParts,
  type ReservationSliceState,
} from '../parts-requisition/parts-requisition.helpers.js';
import { assertPersistedSiteId } from '../site/document-retarget.helpers.js';
import { DISCOUNT_SOURCE_INCLUDE } from './invoice-discount-takeover.js';
import { omitInvoiceSnapshot } from './invoice-response.mapper.js';
import {
  lineRevenueGroup,
  requireLineTaxRate,
  withLineTaxRates,
  type LineTaxContext,
} from './line-tax-rate.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import {
  revenueGroupColumns,
  type DefaultRevenueGroups,
} from '../finance/default-revenue-groups.helpers.js';
import { computeStandardInvoiceTotals } from './invoice-snapshot-v2.js';
import {
  withShopSupplies,
  type ShopSuppliesSettings,
} from './shop-supplies.helpers.js';
import { assertDocumentTotalsWithinCap } from '../workshop/workshop-document-total-cap.js';
import { assertWorkshopInvoiceNotBelowZero } from '../workshop/workshop-deduction-line.js';
import {
  compareWorkshopSortOrder,
  WORKSHOP_LINE_ITEM_ORDER,
} from '../workshop/workshop-line-item-order.js';
import {
  workshopOrderAlreadyInvoiced,
  workshopOrderNoBillableLines,
  workshopOrderNothingNewToBill,
} from '../common/errors/invoice-state-errors.js';
import {
  billedLineFilter,
  invoicesOfCurrentRound,
  type BillingInvoice,
  type BillingOrder,
} from './invoice-billing-rounds.helpers.js';
import { orderPayerOf, orderPayerRecordOf } from './payer/order-payer.js';
import { claimsOfInvoiceLines, withClaimLinks } from './invoice-claim-links.js';

export const DEFAULT_DUE_DAYS = 14;

export interface CustomerAddressLike {
  street?: string | null;
  city?: string | null;
  postal_code?: string | null;
  country?: string | null;
  address_street?: string | null;
  address_city?: string | null;
  address_zip?: string | null;
  address_country?: string | null;
}

export interface InvoiceCustomerAddressSnapshot {
  street: string;
  city: string;
  postal_code: string;
  country: string;
}

export interface DraftInvoiceLineItemInput {
  id?: string;
  catalog_item_id?: string | null;
  catalogItemId?: string | null;
  description: string;
  quantity: Prisma.Decimal | number | string;
  unit_price?: Prisma.Decimal | number | string;
  unitPrice?: Prisma.Decimal | number | string;
  type?: string | null;
  revenue_group_name?: string | null;
  revenueGroupName?: string | null;
  tax_rate?: Prisma.Decimal | number | string | null;
  taxRate?: Prisma.Decimal | number | string;
  /** AUT-4368: printed on the invoice for a 0 % line. */
  tax_reason?: string | null;
  gross_unit_price?: Prisma.Decimal | number | string | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | number | string | null;
  part_execution_status?: WorkshopPartLineExecutionStatus | null;
  cost_bearer?: CostBearer | null;
  is_shop_supplies?: boolean;
  /** AUT-4354: kept when a draft is regenerated. */
  discount_overridden?: boolean;
  order_discount_type?: DiscountType | null;
  order_discount_value?: Prisma.Decimal | number | string | null;
  /** AUT-4354: copied from the source line. */
  price_source?: PriceSource | null;
  price_group_code?: string | null;
  price_rule_id?: string | null;
  price_rule_name?: string | null;
  priced_at?: Date | null;
  package_group_id?: string | null;
  /** AUT-644 */
  line_kind?: InvoiceLineKind | null;
  linked_line_id?: string | null;
  core_value_net?: Prisma.Decimal | number | string | null;
  catalog_item?: { retail_price: Prisma.Decimal } | null;
  /** AUT-4352: LABOR priced with the operation's fixed price. */
  is_fixed_price?: boolean;
  /** AUT-4775: the mark of the workshop line, or of an invoice line being rebuilt. */
  free_of_charge?: boolean | null;
  is_free_of_charge?: boolean;
  createdAt?: Date;
  position?: number | null;
  tenant_id?: string;
}

export interface InvoiceTotals {
  subtotal: Prisma.Decimal;
  taxTotal: Prisma.Decimal;
  total: Prisma.Decimal;
  totalNet: Prisma.Decimal;
  totalTax: Prisma.Decimal;
  totalGross: Prisma.Decimal;
  roundingAmount?: Prisma.Decimal;
}

export function validateCustomerAddress(
  customer: CustomerAddressLike | null | undefined,
): void {
  if (!customer) {
    throw new BadRequestException('Customer address is required');
  }

  const street = (customer.street ?? customer.address_street)?.trim();
  const city = (customer.city ?? customer.address_city)?.trim();
  const postalCode = (customer.postal_code ?? customer.address_zip)?.trim();
  const country = (customer.country ?? customer.address_country)?.trim();

  const fields = [street, city, postalCode, country];
  const isComplete = fields.every((field) => Boolean(field));
  if (!isComplete) {
    throw new BadRequestException(
      'Customer address is incomplete: street, city, postal code, and country are required',
    );
  }
}

export function buildInvoiceCustomerAddressSnapshot(
  customer: CustomerAddressLike,
): InvoiceCustomerAddressSnapshot {
  validateCustomerAddress(customer);
  return {
    street: (customer.street ?? customer.address_street)!.trim(),
    city: (customer.city ?? customer.address_city)!.trim(),
    postal_code: (customer.postal_code ?? customer.address_zip)!.trim(),
    country: (customer.country ?? customer.address_country)!.trim(),
  };
}

function isPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

export function assertDiscountPair(
  label: string,
  discountType: DiscountType | null | undefined,
  discountValue: Prisma.Decimal | number | string | null | undefined,
): void {
  const hasType = isPresent(discountType);
  const hasValue = isPresent(discountValue);
  if (hasType !== hasValue) {
    throw new BadRequestException(
      `${label} discount requires both type and value.`,
    );
  }
}

export function buildInvoiceDueDate(
  fromDate = new Date(),
  dueDays = DEFAULT_DUE_DAYS,
): Date {
  const dueDate = new Date(fromDate);
  dueDate.setDate(dueDate.getDate() + dueDays);
  return dueDate;
}

/** A line that only carries a group name (e.g. shop supplies) gets the id of the group with that name. */
function namedGroupColumns(
  name: string | null,
  defaults: DefaultRevenueGroups | undefined,
) {
  const group = name ? defaults?.named?.get(name) : undefined;
  return group
    ? revenueGroupColumns(group)
    : { revenue_group_id: null, revenue_group_name: name };
}

export const ZERO_RATE_REASON_REQUIRED_CODE =
  'WORKSHOP_ZERO_RATE_REASON_REQUIRED';

/** AUT-4368: a charged 0 % workshop line cannot be invoiced without a reason. */
function zeroRateReason(
  item: DraftInvoiceLineItemInput,
  taxRate: Prisma.Decimal,
  net: Prisma.Decimal,
): string | null {
  if (!taxRate.isZero()) return null;
  const reason = item.tax_reason?.trim() || null;
  if (!reason && !net.isZero()) {
    throw new BadRequestException({
      code: ZERO_RATE_REASON_REQUIRED_CODE,
      message: `Line "${item.description}" has 0 % VAT and needs a reason.`,
      description: item.description,
    });
  }
  return reason;
}

/** A 0 % discount (a removed one on an order line) does not go onto the invoice. */
function lineDiscount(item: DraftInvoiceLineItemInput) {
  const value = isPresent(item.line_discount_value)
    ? new Prisma.Decimal(item.line_discount_value)
    : null;
  return value?.isZero()
    ? { line_discount_type: null, line_discount_value: null }
    : {
        line_discount_type: item.line_discount_type ?? null,
        line_discount_value: value,
      };
}

/** AUT-4354: the invoice line keeps why it got its price. */
function priceReason(item: DraftInvoiceLineItemInput) {
  return item.price_source
    ? {
        price_source: item.price_source,
        price_group_code: item.price_group_code ?? null,
        price_rule_id: item.price_rule_id ?? null,
        price_rule_name: item.price_rule_name ?? null,
        priced_at: item.priced_at ?? null,
      }
    : {};
}

function overriddenDiscount(item: DraftInvoiceLineItemInput) {
  return item.discount_overridden
    ? {
        discount_overridden: true,
        order_discount_type: item.order_discount_type ?? null,
        order_discount_value: item.order_discount_value ?? null,
      }
    : {};
}

/** AUT-644: only core lines carry these columns. */
function coreColumns(item: DraftInvoiceLineItemInput) {
  return {
    ...(item.line_kind ? { line_kind: item.line_kind } : {}),
    ...(item.core_value_net != null
      ? { core_value_net: item.core_value_net }
      : {}),
  };
}

/** Draft invoice items of the lines, core lines pointing at the invoice item of their part. */
export function buildDraftInvoiceItems(
  lines: readonly DraftInvoiceLineItemInput[],
  tenantId: string,
  defaults?: DefaultRevenueGroups,
): Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput[] {
  const linked = new Set(lines.map((line) => line.linked_line_id));
  const itemIds = new Map(
    lines.flatMap((line) =>
      line.id && linked.has(line.id) ? [[line.id, randomUUID()] as const] : [],
    ),
  );
  return lines.map((line, index) => {
    const item = buildDraftInvoiceLineItem(line, index, tenantId, defaults);
    const ownId = line.id ? itemIds.get(line.id) : undefined;
    const linkedId = line.linked_line_id
      ? itemIds.get(line.linked_line_id)
      : undefined;
    return {
      ...item,
      ...(ownId ? { id: ownId } : {}),
      ...(linkedId ? { linked_line_id: linkedId } : {}),
    };
  });
}

export function buildDraftInvoiceLineItem(
  item: DraftInvoiceLineItemInput,
  lineIndex?: number,
  tenantId?: string,
  defaults?: DefaultRevenueGroups,
): Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput {
  const quantity = new Prisma.Decimal(item.quantity);
  const unitPrice = new Prisma.Decimal(item.unit_price ?? item.unitPrice ?? 0);
  const taxRate = requireLineTaxRate(item);
  const net = quantity.mul(unitPrice);
  const taxReason = zeroRateReason(item, taxRate, discountedLineNet(item));

  const discount = lineDiscount(item);

  if (lineIndex !== undefined) {
    assertDiscountPair(
      `Line item ${lineIndex + 1}`,
      discount.line_discount_type,
      discount.line_discount_value,
    );
  }

  const { name: explicitName, group } = lineRevenueGroup(item, defaults);

  return {
    tenant_id: tenantId ?? item.tenant_id ?? '',
    ...(lineIndex !== undefined ? { position: lineIndex } : {}),
    workshop_task_line_item_id: item.id ?? null,
    catalog_item_id: item.catalog_item_id ?? item.catalogItemId ?? null,
    description: item.description,
    quantity,
    unit_price: unitPrice,
    ...(item.gross_unit_price != null
      ? { gross_unit_price: item.gross_unit_price }
      : {}),
    tax_rate: taxRate,
    ...(taxReason ? { tax_reason: taxReason } : {}),
    ...discount,
    ...priceReason(item),
    ...overriddenDiscount(item),
    line_total: net,
    ...coreColumns(item),
    ...(item.is_fixed_price ? { is_fixed_price: true } : {}),
    ...(item.free_of_charge || item.is_free_of_charge
      ? { is_free_of_charge: true }
      : {}),
    ...(explicitName
      ? namedGroupColumns(explicitName, defaults)
      : revenueGroupColumns(group)),
    is_shop_supplies: item.is_shop_supplies === true,
  };
}

export type TotalledDraftLine = {
  id?: string;
  quantity: Prisma.Decimal | number | string;
  unit_price?: Prisma.Decimal | number | string;
  unitPrice?: Prisma.Decimal | number | string;
  tax_rate?: Prisma.Decimal | number | string | null;
  taxRate?: Prisma.Decimal | number | string;
  gross_unit_price?: Prisma.Decimal | number | string | null;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | number | string | null;
  core_value_net?: Prisma.Decimal | number | string | null;
};

/** Draft lines as the totals calculation takes them. */
export function billedInvoiceLines(lineItems: TotalledDraftLine[]) {
  return lineItems.map((item, index) => ({
    id: item.id ?? `line-${index}`,
    quantity: new Prisma.Decimal(item.quantity),
    unitPrice: new Prisma.Decimal(item.unit_price ?? item.unitPrice ?? 0),
    grossUnitPrice:
      item.gross_unit_price == null
        ? null
        : new Prisma.Decimal(item.gross_unit_price),
    taxRate: requireLineTaxRate(item),
    lineDiscountType: item.line_discount_type ?? null,
    lineDiscountValue: isPresent(item.line_discount_value)
      ? new Prisma.Decimal(item.line_discount_value)
      : null,
    coreValueNet: isPresent(item.core_value_net)
      ? new Prisma.Decimal(item.core_value_net)
      : null,
  }));
}

export function calculateInvoiceTotals(
  lineItems: TotalledDraftLine[],
  globalDiscountType: DiscountType | null = null,
  globalDiscountValue: Prisma.Decimal | null = null,
  agreedGross: Prisma.Decimal | null = null,
): InvoiceTotals {
  const totals = computeStandardInvoiceTotals(
    billedInvoiceLines(lineItems),
    globalDiscountType,
    globalDiscountValue,
    agreedGross,
  );
  return {
    ...totals,
    subtotal: totals.totalNet,
    taxTotal: totals.totalTax,
    total: totals.totalGross,
  };
}

export async function findWorkshopOrderForDraftInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  return tx.workshopOrder.findFirst({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: siteId,
    },
    include: {
      tasks: {
        include: {
          line_items: {
            orderBy: WORKSHOP_LINE_ITEM_ORDER,
            include: {
              catalog_item: { select: { retail_price: true } },
              parts_reservations: {
                select: {
                  status: true,
                  quantity: true,
                  quantity_consumed: true,
                  quantity_returned: true,
                  quantity_staged: true,
                },
              },
            },
          },
        },
      },
      invoices: {
        select: {
          id: true,
          invoice_number: true,
          status: true,
          cost_bearer: true,
          customer_id: true,
          claim_group: true,
          billing_round: true,
          fully_credited_at: true,
          global_discount_type: true,
          global_discount_value: true,
          global_discount_target_gross: true,
          notes: true,
          items: { select: { workshop_task_line_item_id: true } },
        },
      },
      vehicle: { select: { make_brand_id: true } },
      customer: true,
      bill_to_customer: true,
    },
  });
}

export type WorkshopOrderForDraftInvoice = NonNullable<
  Awaited<ReturnType<typeof findWorkshopOrderForDraftInvoice>>
>;

export async function loadAndLockWorkshopOrderForInvoice(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<WorkshopOrderForDraftInvoice> {
  let order = await findWorkshopOrderForDraftInvoice(
    tx,
    tenantId,
    siteId,
    orderId,
  );

  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }

  const taskIds = (order.tasks ?? []).map((task) => task.id).sort();
  if (taskIds.length > 0) {
    // eslint-disable-next-line no-restricted-syntax -- invoice creation shares the task-first mutation lock.
    await tx.$queryRaw`
      SELECT id
      FROM workshop_tasks
      WHERE tenant_id = ${tenantId}
        AND id IN (${Prisma.join(taskIds)})
      ORDER BY id
      FOR UPDATE
    `;

    const lockedOrder = await findWorkshopOrderForDraftInvoice(
      tx,
      tenantId,
      siteId,
      orderId,
    );
    if (!lockedOrder) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    order = lockedOrder;
  }

  return order;
}

function assertOrderNotBlockedByParts(
  tasks: Array<{
    line_items?: Array<{
      parts_reservations?: Array<ReservationSliceState> | null;
      part_execution_status?: WorkshopPartLineExecutionStatus | null;
      catalog_item_id?: string | null;
    }>;
  }>,
): void {
  const isBlocked = tasks.some((task) =>
    isTaskBlockedByParts({
      lines: (task.line_items ?? []).map((line) => ({
        catalog_item_id: line.catalog_item_id ?? null,
        part_execution_status: line.part_execution_status ?? null,
      })),
      reservations: (task.line_items ?? []).flatMap(
        (line) => line.parts_reservations ?? [],
      ),
    }),
  );
  if (isBlocked) {
    throw new ConflictException({
      code: 'WORKSHOP_ORDER_PARTS_INCOMPLETE',
      message:
        'Workshop order cannot be invoiced while part work is incomplete.',
    });
  }
}

export function assertOrderInvoiceable(
  order: {
    billing_round?: number | null;
    invoices?: BillingInvoice[] | null;
    status: WorkshopOrderStatus;
    tasks?: Array<{
      line_items?: Array<{
        parts_reservations?: Array<ReservationSliceState> | null;
        part_execution_status?: WorkshopPartLineExecutionStatus | null;
        catalog_item_id?: string | null;
      }>;
    }>;
    customer_id?: string | null;
    site_id?: string | null;
  },
  options: { splitInvoicing?: boolean } = {},
): string {
  // Flag OFF: one invoice per order, a cancelled one still blocks (today's behaviour).
  // Flag ON: the planner skips the (bearer, payer) groups that already have an invoice.
  if (invoicesOfCurrentRound(order).length > 0 && !options.splitInvoicing) {
    throw workshopOrderAlreadyInvoiced();
  }

  if (order.status !== WorkshopOrderStatus.COMPLETED) {
    throw new BadRequestException({
      code: 'INVOICE_ORDER_NOT_COMPLETED',
      message: 'Only COMPLETED workshop orders can create invoices',
      orderStatus: order.status,
    });
  }

  assertOrderNotBlockedByParts(order.tasks ?? []);

  if (!order.customer_id) {
    throw new BadRequestException('Workshop order has no customer to invoice');
  }

  return assertPersistedSiteId(
    order.site_id,
    'Workshop order site ownership is required',
  );
}

export interface DraftInvoiceLinesResult {
  lineItems: Array<DraftInvoiceLineItemInput>;
  itemsData: Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput[];
  totals: InvoiceTotals;
}

/**
 * Keeps the lines of one package together, in the package's item order, at the position of
 * its first line; every other line keeps its position.
 */
export function groupPackageLines<
  T extends { id: string; package_group_id?: string | null; createdAt?: Date },
>(lines: T[]): T[] {
  const byGroup = new Map<string, T[]>();
  for (const line of lines) {
    if (line.package_group_id) {
      byGroup.set(line.package_group_id, [
        ...(byGroup.get(line.package_group_id) ?? []),
        line,
      ]);
    }
  }
  const emitted = new Set<string>();
  return lines.flatMap((line) => {
    const group = line.package_group_id;
    if (!group) return [line];
    if (emitted.has(group)) return [];
    emitted.add(group);
    return (byGroup.get(group) ?? []).sort(compareWorkshopSortOrder);
  });
}

/** Billable (non-cancelled) lines of the tasks in invoice order, package lines kept together. */
export function sortedBillableLinesOfTask<
  L extends {
    id: string;
    linked_line_id?: string | null;
    part_execution_status?: WorkshopPartLineExecutionStatus | null;
    package_group_id?: string | null;
    createdAt?: Date;
  },
>(task: { line_items?: L[] }): L[] {
  return groupPackageLines(
    withoutLinesOfCancelledParts(task.line_items ?? [])
      .filter(
        (line) =>
          line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
      .sort(compareWorkshopSortOrder),
  );
}

export function sortTasksForInvoice<T extends { id: string; createdAt?: Date }>(
  tasks: T[],
): T[] {
  return [...tasks].sort(compareWorkshopSortOrder);
}

/**
 * The lines a draft of the order carries, shop supplies included, before they become invoice items. A read-only
 * preview stops here: a missing detail such as a 0 % reason blocks the draft, not the preview (AUT-4048).
 */
export function draftLineInputsFromOrder(
  order: Parameters<typeof buildDraftInvoiceLinesFromOrder>[0],
  shopSupplies: ShopSuppliesSettings | null,
  excludeInvoiceId?: string,
): DraftInvoiceLineItemInput[] {
  const billableLines = sortTasksForInvoice(order.tasks ?? []).flatMap(
    sortedBillableLinesOfTask,
  );
  const isBilled = billedLineFilter(order, excludeInvoiceId);
  const taskLines = billableLines.filter((line) => !isBilled(line.id));

  if (taskLines.length === 0 && billableLines.length > 0) {
    throw workshopOrderNothingNewToBill();
  }
  if (taskLines.length === 0) {
    throw workshopOrderNoBillableLines();
  }
  return withShopSupplies(taskLines, shopSupplies);
}

/** The invoice recipient decides the § 24 flag; the legal entity of the site decides the country. */
export function altteilContext(
  order: {
    customer?: { vat_flat_rate_farmer?: boolean } | null;
    bill_to_customer?: { vat_flat_rate_farmer?: boolean } | null;
  },
  tax: LineTaxContext,
): AltteilContext {
  return {
    country: tax.country,
    flatRateFarmer: orderPayerRecordOf(order)?.vat_flat_rate_farmer === true,
  };
}

export function buildDraftInvoiceLinesFromOrder(
  order: BillingOrder & {
    customer?: { vat_flat_rate_farmer?: boolean } | null;
    bill_to_customer?: { vat_flat_rate_farmer?: boolean } | null;
    tasks?: Array<{
      id: string;
      createdAt?: Date;
      line_items?: Array<DraftInvoiceLineItemInput & { id: string }>;
    }>;
  },
  tenantId: string,
  shopSupplies: ShopSuppliesSettings | null,
  tax: LineTaxContext,
  excludeInvoiceId?: string,
): DraftInvoiceLinesResult {
  const lineItems: DraftInvoiceLineItemInput[] = withAltteilVatLines(
    withLineTaxRates(
      draftLineInputsFromOrder(order, shopSupplies, excludeInvoiceId),
      tax,
    ),
    altteilContext(order, tax),
  );

  const itemsData = buildDraftInvoiceItems(lineItems, tenantId, tax.defaults);
  const totals = calculateInvoiceTotals(lineItems);
  // Above the Decimal(10,2) total columns the insert would end in P2020 (AUT-2495): answer 422 with an own code instead.
  assertDocumentTotalsWithinCap({
    total_net: totals.totalNet,
    total_gross: totals.totalGross,
  });
  assertDiscountPair('Global', null, null);

  return { lineItems, itemsData, totals };
}

function sanitizeInvoiceVehicle<
  T extends {
    identity_resolution_generation?: string | null;
    identity_resolution_token?: string | null;
  },
>(vehicle: T | null | undefined) {
  if (!vehicle) {
    return vehicle;
  }
  return stripVehicleIdentityResolutionState(vehicle);
}

function handleInvoiceCreationError(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw workshopOrderAlreadyInvoiced();
  }
  throw error;
}

/** AUT-4829: what a new draft copies from the credited invoice of its lines. */
export interface TakenOverColumns {
  global_discount_type?: DiscountType | null;
  global_discount_value?: Prisma.Decimal | null;
  global_discount_target_gross?: Prisma.Decimal | null;
  discount_source_invoice_id?: string;
  notes?: string;
}

export interface PersistDraftInvoiceParams {
  order: {
    id: string;
    billing_round?: number | null;
    customer_id?: string | null;
    bill_to_customer_id?: string | null;
    vehicle_id?: string | null;
    customer?: { show_parts_discount?: boolean } | null;
    bill_to_customer?: { show_parts_discount?: boolean } | null;
    tasks?: Parameters<typeof claimsOfInvoiceLines>[1]['order']['tasks'];
  };
  itemsData: Prisma.InvoiceItemUncheckedCreateWithoutInvoiceInput[];
  /** With the discount of `takenOver` already deducted. */
  totals: InvoiceTotals;
  takenOver?: TakenOverColumns;
  tenantId: string;
  orderSiteId: string;
  /** AUT-640: split invoicing. Omitted = today's single customer invoice. */
  split?: {
    costBearer: CostBearer;
    payerCustomerId: string;
    /** AUT-4656: set on a per-claim draft, see `CostBearerLineGroup.claimGroup`. */
    claimGroup: string | null;
  };
}

/** AUT-4354: the bill-to customer decides whether the discount is printed; other payers always see it. */
function recipientPrintSwitch(
  order: {
    customer?: { show_parts_discount?: boolean } | null;
    bill_to_customer?: { show_parts_discount?: boolean } | null;
  },
  costBearer?: CostBearer,
) {
  const recipient = orderPayerRecordOf(order);
  const forCustomer = !costBearer || costBearer === CostBearer.CUSTOMER;
  return forCustomer && recipient?.show_parts_discount === false
    ? { show_parts_discount: false }
    : {};
}

export async function persistDraftInvoice(
  tx: Prisma.TransactionClient,
  params: PersistDraftInvoiceParams,
) {
  const { order, itemsData, totals, tenantId, orderSiteId, split } = params;
  assertWorkshopInvoiceNotBelowZero(totals.totalGross);

  if (!order.customer_id) {
    throw new BadRequestException('Workshop order has no customer to invoice');
  }

  const site = await tx.site.findFirst({
    where: { id: orderSiteId, tenant_id: tenantId },
    select: { id: true, legal_entity_id: true },
  });
  if (!site) {
    throw new NotFoundException('Workshop order site not found');
  }

  const { items, warrantyClaimId } = withClaimLinks(
    itemsData,
    await claimsOfInvoiceLines(tx, {
      tenantId,
      costBearer: split?.costBearer,
      splitInvoicing: !!split,
      order,
      lineIds: itemsData.map((item) => item.workshop_task_line_item_id),
    }),
  );

  try {
    const invoice = await tx.invoice.create({
      data: {
        tenant_id: tenantId,
        customer_id: split?.payerCustomerId ?? orderPayerOf(order).customerId!,
        ...(split
          ? { cost_bearer: split.costBearer, claim_group: split.claimGroup }
          : {}),
        warranty_claim_id: warrantyClaimId,
        vehicle_id: order.vehicle_id,
        workshop_order_id: order.id,
        ...recipientPrintSwitch(order, split?.costBearer),
        billing_round: order.billing_round ?? 0,
        site_id: site.id,
        legal_entity_id: site.legal_entity_id,
        currency: 'EUR',
        status: InvoiceStatus.DRAFT,
        date: new Date(),
        due_date: buildInvoiceDueDate(),
        total_net: totals.totalNet,
        total_tax: totals.totalTax,
        total_gross: totals.totalGross,
        ...params.takenOver,
        items: {
          create: items,
        },
      },
      include: {
        items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
        customer: true,
        vehicle: true,
        workshop_order: true,
        ...DISCOUNT_SOURCE_INCLUDE,
      },
    });

    return omitInvoiceSnapshot({
      ...invoice,
      vehicle: sanitizeInvoiceVehicle(invoice.vehicle),
    });
  } catch (error) {
    handleInvoiceCreationError(error);
  }
}

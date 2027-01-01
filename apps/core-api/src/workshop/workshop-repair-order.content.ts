import {
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopRepairOrderPriceMode,
} from '@prisma/client';
import { hashCanonicalJson } from '../invoices/invoice-snapshot-hash.js';
import {
  loadCheckInProtocolFacts,
  toPartyFacts,
  type CheckInProtocolFacts,
} from './workshop-check-in-protocol-facts.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateCustomerSendBlockers,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import { loadEstimatePricing } from './workshop-estimate-pricing.js';
import { ORDER_LINES_SELECT } from './workshop-estimate-overrun-sync.js';
import { findCurrentRepairOrderTerms } from './workshop-repair-order-terms.helpers.js';

type Party = NonNullable<CheckInProtocolFacts['customer']>;

export type RepairOrderTerms = { version: number; de: string; en: string };

/** What the customer is asked to sign, as the order stands now. */
export type RepairOrderContent = {
  orderNumber: string;
  customer: Party | null;
  /** Null when the customer pays. */
  payer: Party | null;
  vehicle: {
    make: string;
    model: string;
    plate: string | null;
    vin: string | null;
    mileage: number | null;
  };
  reportedIssue: string | null;
  tasks: { id: string; title: string }[];
  /** Customer share of the entered lines including VAT; null without lines or while one has no price. */
  linesTotalGrossCents: number | null;
  terms: RepairOrderTerms | null;
};

export type RepairOrderOrder = {
  status: WorkshopOrderStatus;
  purpose: WorkshopOrderPurpose;
  legalEntityId: string | null;
  timeZone: string;
  company: CheckInProtocolFacts['company'];
  approvalLimitCents: number | null;
  /** `YYYY-MM-DD` of the promised pickup in the site's time zone. */
  wishedDateDefault: string | null;
  content: RepairOrderContent;
};

const ORDER_SELECT = {
  order_number: true,
  status: true,
  purpose: true,
  odometer: true,
  customer_id: true,
  bill_to_customer_id: true,
  bill_to_customer: true,
  approval_limit_cents: true,
  site: { select: { legal_entity_id: true } },
  tasks: {
    ...ORDER_LINES_SELECT.tasks,
    where: { customer_declined_at: null },
    select: { ...ORDER_LINES_SELECT.tasks.select, title: true },
  },
} satisfies Prisma.WorkshopOrderSelect;

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayInTimeZone(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

async function loadTerms(
  db: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string | null,
): Promise<RepairOrderTerms | null> {
  if (!legalEntityId) return null;
  const row = await findCurrentRepairOrderTerms(db, tenantId, legalEntityId);
  if (!row || (!row.body_de && !row.body_en)) return null;
  return { version: row.version, de: row.body_de, en: row.body_en };
}

async function linesTotalCents(
  db: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string },
  tasks: Parameters<typeof collectEstimateSourceLines>[0],
): Promise<number | null> {
  const sources = collectEstimateSourceLines(tasks);
  if (sources.length === 0) return null;
  // A line still without a price would understate what the customer signs.
  const unpriced = collectEstimateCustomerSendBlockers(sources).some(
    (blocker) => blocker.code === 'ZERO_UNIT_PRICE',
  );
  if (unpriced) return null;
  const pricing = await loadEstimatePricing(db, scope.tenantId, scope.siteId);
  const totals = buildWorkshopEstimateTotals(
    buildWorkshopEstimateLines(sources, pricing),
  );
  return new Prisma.Decimal(totals.total_gross)
    .times(100)
    .toDecimalPlaces(0)
    .toNumber();
}

/** The order of the active site with everything a repair order prints; 404 for another site. */
export async function loadRepairOrderOrder(
  db: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; orderId: string },
): Promise<RepairOrderOrder> {
  const facts = await loadCheckInProtocolFacts(db, scope);
  const order = await db.workshopOrder.findFirstOrThrow({
    where: {
      id: scope.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    select: ORDER_SELECT,
  });
  const legalEntityId = order.site?.legal_entity_id ?? null;
  const payer =
    order.bill_to_customer && order.bill_to_customer_id !== order.customer_id
      ? toPartyFacts(order.bill_to_customer)
      : null;
  return {
    status: order.status,
    purpose: order.purpose,
    legalEntityId,
    timeZone: facts.time_zone,
    company: facts.company,
    approvalLimitCents: order.approval_limit_cents,
    wishedDateDefault: facts.pickup_promised_at
      ? dayInTimeZone(new Date(facts.pickup_promised_at), facts.time_zone)
      : null,
    content: {
      orderNumber: order.order_number,
      customer: facts.customer,
      payer,
      vehicle: {
        make: facts.vehicle.make,
        model: facts.vehicle.model,
        plate: facts.vehicle.plate,
        vin: facts.vehicle.vin,
        mileage: order.odometer,
      },
      reportedIssue: facts.customer_request,
      tasks: order.tasks.map((task) => ({ id: task.id, title: task.title })),
      linesTotalGrossCents: await linesTotalCents(db, scope, order.tasks),
      terms: await loadTerms(db, scope.tenantId, legalEntityId),
    },
  };
}

/** Proves at signing that the customer saw what the order still says. */
export function repairOrderContentHash(content: RepairOrderContent): string {
  const { terms, ...rest } = content;
  return hashCanonicalJson({ ...rest, termsVersion: terms?.version ?? null });
}

/** What is frozen on the row: never changes, whatever happens to the order later. */
export type RepairOrderSnapshot = {
  schema_version: 1;
  locale: 'de' | 'en';
  time_zone: string;
  order_number: string;
  company: CheckInProtocolFacts['company'];
  customer: Party | null;
  payer: Party | null;
  vehicle: RepairOrderContent['vehicle'];
  reported_issue: string | null;
  tasks: RepairOrderContent['tasks'];
  price: {
    mode: WorkshopRepairOrderPriceMode;
    lines_total_gross_cents: number | null;
    upper_limit_cents: number | null;
  };
  wished_date: string | null;
  terms: { version: number; body: string } | null;
  /** The order's approval limit when the document was created; not printed. */
  order_limit_cents: number | null;
};

export function buildRepairOrderSnapshot(
  order: RepairOrderOrder,
  choice: {
    locale: 'de' | 'en';
    priceMode: WorkshopRepairOrderPriceMode;
    upperLimitCents: number | null;
    wishedDate: string | null;
  },
): RepairOrderSnapshot {
  const { content } = order;
  const body = content.terms?.[choice.locale] ?? '';
  return {
    schema_version: 1,
    order_limit_cents: order.approvalLimitCents,
    locale: choice.locale,
    time_zone: order.timeZone,
    order_number: content.orderNumber,
    company: order.company,
    customer: content.customer,
    payer: content.payer,
    vehicle: content.vehicle,
    reported_issue: content.reportedIssue,
    tasks: content.tasks,
    price: {
      mode: choice.priceMode,
      lines_total_gross_cents:
        choice.priceMode === WorkshopRepairOrderPriceMode.LINES
          ? content.linesTotalGrossCents
          : null,
      upper_limit_cents: choice.upperLimitCents,
    },
    wished_date: choice.wishedDate,
    // An empty text prints no terms section.
    terms:
      content.terms && body ? { version: content.terms.version, body } : null,
  };
}

import { BadRequestException, ConflictException } from '@nestjs/common';
import { discountedLineNet } from './line-net.js';
import { CostBearer, InvoiceLineKind, Prisma } from '@prisma/client';
import { altteilCoreValue } from './core-lines.js';
import type { DraftInvoiceLineItemInput } from './invoice-creation.helpers.js';
import {
  toIsoDate,
  validRateSelect,
} from '../labor/labor-price-group-rate.helpers.js';

/** AUT-640: a workshop line as the split planner sees it. */
type SplitSourceLine = DraftInvoiceLineItemInput & {
  id: string;
  customer_share_pct?: Prisma.Decimal | number | string | null;
};

/** AUT-4587: who a warranty or goodwill line is billed to. `error` = nobody can be picked. */
export interface LinePayerChoice {
  payerCustomerId: string | null;
  laborHourlyRate: Prisma.Decimal | null;
  /** The payer was chosen on the task, not proposed. */
  chosen: boolean;
  error?: ConflictException;
}

/** Lines of one invoice-to-be: one cost bearer and payer, one warranty claim at most. */
export interface CostBearerLineGroup {
  costBearer: CostBearer;
  lines: DraftInvoiceLineItemInput[];
  warrantyClaimId: string | null;
  /** Absent for the customer, whose payer is the order's bill-to. */
  payer?: LinePayerChoice;
}

interface CostBearerSplit {
  groups: CostBearerLineGroup[];
  /** INTERNAL lines: no invoice, only a settlement summary. */
  internalLines: DraftInvoiceLineItemInput[];
}

const CENTS = 2;
const ROUND = Prisma.Decimal.ROUND_HALF_UP;

/** True when any task or line carries a cost bearer other than CUSTOMER. */
export function hasNonCustomerCostBearer(
  tasks: Array<{
    cost_bearer?: CostBearer | null;
    line_items?: Array<{ cost_bearer?: CostBearer | null }>;
  }>,
): boolean {
  return tasks.some((task) =>
    (task.line_items ?? []).some(
      (line) => effectiveLineCostBearer(task, line) !== CostBearer.CUSTOMER,
    ),
  );
}
/** The line's own bearer, else the task's, else the customer. */
export function effectiveLineCostBearer(
  task: { cost_bearer?: CostBearer | null },
  line: Pick<DraftInvoiceLineItemInput, 'cost_bearer'>,
): CostBearer {
  return line.cost_bearer ?? task.cost_bearer ?? CostBearer.CUSTOMER;
}

function shareFraction(
  line: Pick<SplitSourceLine, 'customer_share_pct'>,
): Prisma.Decimal {
  if (line.customer_share_pct == null) {
    return new Prisma.Decimal(0);
  }
  const pct = new Prisma.Decimal(line.customer_share_pct);
  if (pct.lt(0) || pct.gt(100)) {
    throw new BadRequestException(
      'customer_share_pct must be between 0 and 100',
    );
  }
  return pct.div(100);
}

/** Hourly labor the payer's price group re-prices (packages keep their price). */
function isHourlyLabor(
  line: Pick<DraftInvoiceLineItemInput, 'type' | 'package_group_id'>,
) {
  return line.type === 'LABOR' && !line.package_group_id;
}

/**
 * Splits a GOODWILL line into customer part and goodwill part by amount.
 * The customer amount is the line net times the share, rounded to cents. The goodwill part is the
 * remainder, so both parts add up exactly to the line net (no cent is lost to per-invoice rounding).
 * With a payer labor rate, the goodwill part of an hourly labor line is the goodwill share of the hours at
 * that rate; the customer part stays at the shop price. A part keeps the original quantity and a
 * cent-exact unit price when that is possible and is booked as quantity 1 at the part amount otherwise.
 */
export function splitGoodwillLine<T extends SplitSourceLine>(
  line: T,
  options: { goodwillLaborRate?: Prisma.Decimal | null } = {},
): { customer: T | null; goodwill: T | null } {
  const fraction = shareFraction(line);
  const quantity = new Prisma.Decimal(line.quantity);
  const net = discountedLineNet(line).toDecimalPlaces(CENTS, ROUND);
  const customerNet = net.mul(fraction).toDecimalPlaces(CENTS, ROUND);
  const rate = options.goodwillLaborRate;
  const goodwillNet =
    rate && isHourlyLabor(line)
      ? quantity
          .mul(rate)
          .toDecimalPlaces(CENTS, ROUND)
          .mul(new Prisma.Decimal(1).sub(fraction))
          .toDecimalPlaces(CENTS, ROUND)
      : net.sub(customerNet);
  const part = (amount: Prisma.Decimal, bearer: CostBearer): T | null => {
    if (amount.lte(0)) return null;
    const price = quantity.gt(0)
      ? amount.div(quantity).toDecimalPlaces(CENTS, ROUND)
      : amount;
    const exact =
      quantity.gt(0) &&
      quantity.mul(price).toDecimalPlaces(CENTS, ROUND).eq(amount);
    return {
      ...line,
      quantity: exact ? quantity : new Prisma.Decimal(1),
      unit_price: exact ? price : amount,
      unitPrice: undefined,
      // The gross price belonged to the whole line; the part is priced from its net amount.
      gross_unit_price: null,
      // The net after discount is split, so the parts carry no discount of their own.
      line_discount_type: null,
      line_discount_value: null,
      cost_bearer: bearer,
      customer_share_pct: null,
    };
  };
  return withSharedCoreValue(line, fraction, {
    customer: part(customerNet, CostBearer.CUSTOMER),
    goodwill: part(goodwillNet, CostBearer.GOODWILL),
  });
}

/**
 * AUT-644: the Altteil base belongs to the whole part line, so it is worked out once and split by the same
 * share; the goodwill part takes the remainder.
 */
function withSharedCoreValue<T extends SplitSourceLine>(
  line: T,
  fraction: Prisma.Decimal,
  parts: { customer: T | null; goodwill: T | null },
): { customer: T | null; goodwill: T | null } {
  const { customer, goodwill } = parts;
  if (line.line_kind !== InvoiceLineKind.PART_EXCHANGE) return parts;
  if (!customer || !goodwill) return parts;
  const { coreValue } = altteilCoreValue({
    actualCoreValue:
      line.core_value_net == null
        ? null
        : new Prisma.Decimal(line.core_value_net),
    listUnitPrice:
      line.catalog_item?.retail_price ??
      new Prisma.Decimal(line.unit_price ?? line.unitPrice ?? 0),
    quantity: new Prisma.Decimal(line.quantity),
  });
  const share = coreValue.mul(fraction).toDecimalPlaces(CENTS, ROUND);
  return {
    customer: { ...customer, core_value_net: share },
    goodwill: { ...goodwill, core_value_net: coreValue.sub(share) },
  };
}

/** A group counts as chosen once one of its tasks names the payer. */
function keepChoice(group: CostBearerLineGroup, payer?: LinePayerChoice) {
  if (group.payer && payer?.chosen) {
    group.payer = { ...group.payer, chosen: true };
  }
}

/** Groups the billable lines by cost bearer and payer; GOODWILL lines are split by customer share. */
export function splitLinesByCostBearer(
  lines: Array<
    DraftInvoiceLineItemInput & {
      _warrantyClaimId?: string | null;
      _payer?: LinePayerChoice;
    }
  >,
  options: { goodwillLaborRate?: Prisma.Decimal | null } = {},
): CostBearerSplit {
  const byPayer = new Map<string, CostBearerLineGroup>();
  const internalLines: DraftInvoiceLineItemInput[] = [];
  const push = (
    bearer: CostBearer,
    line: DraftInvoiceLineItemInput,
    claimId: string | null,
    payer?: LinePayerChoice,
  ) => {
    if (bearer === CostBearer.INTERNAL) {
      internalLines.push(line);
      return;
    }
    const key = `${bearer}:${payer?.payerCustomerId ?? ''}`;
    const group: CostBearerLineGroup = byPayer.get(key) ?? {
      costBearer: bearer,
      lines: [],
      warrantyClaimId: null,
      ...(payer ? { payer } : {}),
    };
    group.lines.push(line);
    group.warrantyClaimId ??= claimId;
    keepChoice(group, payer);
    byPayer.set(key, group);
  };

  for (const raw of lines) {
    const { _warrantyClaimId: claimId = null, _payer: payer, ...line } = raw;
    const bearer = line.cost_bearer ?? CostBearer.CUSTOMER;
    if (bearer === CostBearer.GOODWILL) {
      const parts = splitGoodwillLine(
        line as SplitSourceLine & DraftInvoiceLineItemInput,
        {
          goodwillLaborRate: payer
            ? payer.laborHourlyRate
            : options.goodwillLaborRate,
        },
      );
      if (parts.customer) push(CostBearer.CUSTOMER, parts.customer, claimId);
      if (parts.goodwill) {
        push(CostBearer.GOODWILL, parts.goodwill, claimId, payer);
      }
      continue;
    }
    push(
      bearer,
      line,
      claimId,
      bearer === CostBearer.CUSTOMER ? undefined : payer,
    );
  }
  const order: CostBearer[] = [
    CostBearer.CUSTOMER,
    CostBearer.WARRANTY,
    CostBearer.GOODWILL,
  ];
  return {
    groups: order.flatMap((bearer) =>
      [...byPayer.values()].filter((group) => group.costBearer === bearer),
    ),
    internalLines,
  };
}

export interface CostBearerPayerResolution {
  payerCustomerId: string;
  laborHourlyRate: Prisma.Decimal | null;
}

type PriceGroupRow = {
  hourly_rate: Prisma.Decimal;
  is_active: boolean;
  rates?: { hourly_rate: Prisma.Decimal }[];
} | null;

export type PayerRow = {
  brand_id: number | null;
  /** AUT-4587: null or absent = every company. */
  legal_entity_id?: string | null;
  payer_customer_id: string;
  labor_price_group: PriceGroupRow;
};

export function laborRateOf(group: PriceGroupRow): Prisma.Decimal | null {
  return group?.is_active
    ? (group.rates?.[0]?.hourly_rate ?? group.hourly_rate)
    : null;
}

/** Company and brand (3), brand (2), company (1), general (0): the rows of the most exact level. */
export function mostExactPayerRows<
  T extends Pick<PayerRow, 'brand_id' | 'legal_entity_id'>,
>(rows: T[], vehicleBrandId: number | null, legalEntityId: string | null): T[] {
  const rank = (row: T) =>
    (row.brand_id === null ? 0 : 2) + (row.legal_entity_id ? 1 : 0);
  const fitting = rows.filter(
    (row) =>
      (row.brand_id === null || row.brand_id === vehicleBrandId) &&
      (!row.legal_entity_id || row.legal_entity_id === legalEntityId),
  );
  const best = Math.max(...fitting.map(rank));
  return fitting.filter((row) => rank(row) === best);
}

/** The most exact configured payer wins; none = blocked, never guessed. */
export function pickCostBearerPayer(
  rows: PayerRow[],
  bearer: CostBearer,
  vehicleBrandId: number | null,
  legalEntityId: string | null = null,
): CostBearerPayerResolution {
  const candidates = mostExactPayerRows(rows, vehicleBrandId, legalEntityId);
  if (candidates.length === 0) {
    throw new ConflictException({
      code: 'COST_BEARER_PAYER_MISSING',
      message: `No payer is configured for cost bearer ${bearer}. Configure a payer before invoicing.`,
    });
  }
  if (candidates.length > 1) {
    throw new ConflictException({
      code: 'COST_BEARER_PAYER_AMBIGUOUS',
      message: `Several payers are configured for cost bearer ${bearer}.`,
    });
  }
  const [payer] = candidates;
  return {
    payerCustomerId: payer.payer_customer_id,
    laborHourlyRate: laborRateOf(payer.labor_price_group),
  };
}

export function payerRowSelect() {
  return {
    brand_id: true,
    legal_entity_id: true,
    payer_customer_id: true,
    labor_price_group: {
      select: {
        hourly_rate: true,
        is_active: true,
        rates: validRateSelect(toIsoDate(new Date())),
      },
    },
  } as const;
}

/** Payer price group (e.g. warranty rate) replaces the hourly price of hourly labor lines. */
export function applyPayerLaborRate(
  lines: DraftInvoiceLineItemInput[],
  hourlyRate: Prisma.Decimal | null,
): DraftInvoiceLineItemInput[] {
  if (!hourlyRate) return lines;
  return lines.map((line) =>
    isHourlyLabor(line)
      ? {
          ...line,
          unit_price: hourlyRate,
          unitPrice: undefined,
          // The gross price belonged to the old rate and would contradict the new net price.
          gross_unit_price: null,
        }
      : line,
  );
}

export interface InternalSettlementSummary {
  lineCount: number;
  totalNet: string;
}

/** Internal work has no invoice and no number: only the net value is reported for settlement. */
export function buildInternalSettlementSummary(
  lines: DraftInvoiceLineItemInput[],
): InternalSettlementSummary | null {
  if (lines.length === 0) return null;
  const totalNet = lines.reduce(
    (sum, line) => sum.add(discountedLineNet(line)),
    new Prisma.Decimal(0),
  );
  return {
    lineCount: lines.length,
    totalNet: totalNet.toDecimalPlaces(2).toFixed(2),
  };
}

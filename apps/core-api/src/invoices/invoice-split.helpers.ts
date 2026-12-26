import { BadRequestException, ConflictException } from '@nestjs/common';
import { discountedLineNet } from './line-net.js';
import { CostBearer, Prisma } from '@prisma/client';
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

/** Lines of one invoice-to-be: one cost bearer, one warranty claim at most. */
export interface CostBearerLineGroup {
  costBearer: CostBearer;
  lines: DraftInvoiceLineItemInput[];
  warrantyClaimId: string | null;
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
  return {
    customer: part(customerNet, CostBearer.CUSTOMER),
    goodwill: part(goodwillNet, CostBearer.GOODWILL),
  };
}

/** Groups the billable lines by effective cost bearer; GOODWILL lines are split by customer share. */
export function splitLinesByCostBearer(
  lines: Array<
    DraftInvoiceLineItemInput & { _warrantyClaimId?: string | null }
  >,
  options: { goodwillLaborRate?: Prisma.Decimal | null } = {},
): CostBearerSplit {
  const byBearer = new Map<CostBearer, CostBearerLineGroup>();
  const internalLines: DraftInvoiceLineItemInput[] = [];
  const push = (
    bearer: CostBearer,
    line: DraftInvoiceLineItemInput,
    claimId: string | null,
  ) => {
    if (bearer === CostBearer.INTERNAL) {
      internalLines.push(line);
      return;
    }
    const group = byBearer.get(bearer) ?? {
      costBearer: bearer,
      lines: [],
      warrantyClaimId: null,
    };
    group.lines.push(line);
    group.warrantyClaimId ??= claimId;
    byBearer.set(bearer, group);
  };

  for (const raw of lines) {
    const { _warrantyClaimId: claimId = null, ...line } = raw;
    const bearer = line.cost_bearer ?? CostBearer.CUSTOMER;
    if (bearer === CostBearer.GOODWILL) {
      const parts = splitGoodwillLine(
        line as SplitSourceLine & DraftInvoiceLineItemInput,
        options,
      );
      if (parts.customer) push(CostBearer.CUSTOMER, parts.customer, claimId);
      if (parts.goodwill) push(CostBearer.GOODWILL, parts.goodwill, claimId);
      continue;
    }
    push(bearer, line, claimId);
  }
  const order: CostBearer[] = [
    CostBearer.CUSTOMER,
    CostBearer.WARRANTY,
    CostBearer.GOODWILL,
  ];
  return {
    groups: order.flatMap((bearer) => byBearer.get(bearer) ?? []),
    internalLines,
  };
}

export interface CostBearerPayerResolution {
  payerCustomerId: string;
  laborHourlyRate: Prisma.Decimal | null;
}

type PayerRow = {
  brand_id: number | null;
  payer_customer_id: string;
  labor_price_group: {
    hourly_rate: Prisma.Decimal;
    is_active: boolean;
    rates?: { hourly_rate: Prisma.Decimal }[];
  } | null;
};

/** Brand-specific payer wins over the default (brand-less) payer; none = blocked, never guessed. */
export function pickCostBearerPayer(
  rows: PayerRow[],
  bearer: CostBearer,
  vehicleBrandId: number | null,
): CostBearerPayerResolution {
  const specific =
    vehicleBrandId == null
      ? []
      : rows.filter((row) => row.brand_id === vehicleBrandId);
  const candidates =
    specific.length > 0 ? specific : rows.filter((r) => r.brand_id === null);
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
  const group = payer.labor_price_group;
  return {
    payerCustomerId: payer.payer_customer_id,
    laborHourlyRate: group?.is_active
      ? (group.rates?.[0]?.hourly_rate ?? group.hourly_rate)
      : null,
  };
}

export async function resolveCostBearerPayer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bearer: CostBearer,
  vehicleBrandId: number | null,
): Promise<CostBearerPayerResolution> {
  const rows = await tx.costBearerPayer.findMany({
    where: {
      tenant_id: tenantId,
      cost_bearer: bearer,
      OR: [
        { brand_id: null },
        ...(vehicleBrandId == null ? [] : [{ brand_id: vehicleBrandId }]),
      ],
    },
    select: {
      brand_id: true,
      payer_customer_id: true,
      labor_price_group: {
        select: {
          hourly_rate: true,
          is_active: true,
          rates: validRateSelect(toIsoDate(new Date())),
        },
      },
    },
  });
  return pickCostBearerPayer(rows, bearer, vehicleBrandId);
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

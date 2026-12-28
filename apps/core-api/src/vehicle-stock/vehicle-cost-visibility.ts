import { Inject, Injectable, Optional } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';

/** Whether the caller holds `vehicle_stock.cost.read` (tenant-scoped, custom roles included). */
export function canReadVehicleCost(
  tenantContext: TenantContextService,
  permissionResolver: PermissionResolver | undefined,
): Promise<boolean> {
  return callerHoldsPermission(
    tenantContext,
    permissionResolver,
    'vehicle_stock.cost.read',
  );
}

/**
 * AUT-3609: the vehicle stock reports also show Einstand and Rohertrag to `vehicle_stock.report.margin`
 * (accounting), which holds no cost right anywhere else.
 */
const REPORT_COST_PERMISSIONS = [
  'vehicle_stock.cost.read',
  'vehicle_stock.report.margin',
] as const;

/** Response projection of vehicle-stock endpoints: purchase cost and margin only for `vehicle_stock.cost.read`. */
@Injectable()
export class VehicleCostVisibility {
  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /** Whether the caller may see purchase cost (Einkaufspreis, Kostenbasis) and margin. */
  canRead(): Promise<boolean> {
    return canReadVehicleCost(this.tenantContext, this.permissionResolver);
  }

  /** Whether the caller may see purchase cost inside the vehicle stock reports. */
  async canReadReportCost(): Promise<boolean> {
    for (const permission of REPORT_COST_PERMISSIONS) {
      const held = await callerHoldsPermission(
        this.tenantContext,
        this.permissionResolver,
        permission,
      );
      if (held) return true;
    }
    return false;
  }

  /** Awaits `result` and removes cost/margin keys unless the caller holds the permission. */
  async project<P extends Promise<unknown>>(result: P): Promise<Awaited<P>> {
    const [value, allowed] = await Promise.all([result, this.canRead()]);
    return allowed ? value : omitVehicleCost(value);
  }

  /** Like `project` for a booked cost entry, whose `amount` is itself purchase cost. */
  async projectCostEntry<P extends Promise<unknown>>(
    result: P,
  ): Promise<Awaited<P>> {
    const [value, allowed] = await Promise.all([result, this.canRead()]);
    if (allowed) return value;
    return strip(
      value,
      (key) => key === 'amount' || COST_KEYS.has(key),
    ) as Awaited<P>;
  }

  /**
   * Safety net for every other endpoint that embeds vehicle or purchase rows: removes the Einstand unless the caller
   * holds the permission. A purchase draft keeps its price for callers who record purchases.
   */
  async redact<T>(value: T): Promise<T> {
    const rawCost = isRawCost(false);
    const holdsCost: KeyRule = (key, owner, ownerKey) =>
      key === LABOR_SUMMARY_KEY || rawCost(key, owner, ownerKey);
    if (!hasKey(value, holdsCost) || (await this.canRead())) {
      return value;
    }
    const recordsPurchases = await callerHoldsPermission(
      this.tenantContext,
      this.permissionResolver,
      'vehicle_purchase.create',
    );
    return strip(value, isRawCost(recordsPurchases), '', withoutLaborCost) as T;
  }
}

/** Vehicle and sale columns that hold the Einstand under a name no other domain uses. */
const EINSTAND_KEYS: ReadonlySet<string> = new Set([
  'stock_cost_basis',
  'cost_basis_snapshot',
  'margin_vat_snapshot',
  'purchase_price_snapshot',
  'input_vat_snapshot',
]);

/** AUT-4413: internal labor cost rates of categories, operations and order lines. */
const LABOR_RATE_KEYS: ReadonlySet<string> = new Set([
  'internalCost',
  'internalCostRate',
  'default_internal_cost_rate',
  // Column names: some responses pass Prisma rows through (order and vehicle `line_items`).
  'internal_cost_rate',
  'internal_cost',
  // AUT-4682: the cost of a fee line, the same figure as its ledger row.
  'stock_prep_cost',
]);

const LABOR_SUMMARY_KEY = 'labor_summary';

/**
 * AUT-4413: labor cost and margin give the internal rate away (cost divided by hours), so the order's labor summary
 * reads like one without any rate. Nulled, not removed: the MCP output schema requires the keys.
 */
function withoutLaborCost(key: string, value: unknown): unknown {
  if (key !== LABOR_SUMMARY_KEY || !isPlainObject(value)) return value;
  const { line_items: lines, totals } = value;
  return {
    ...value,
    line_items: (Array.isArray(lines) ? lines : []).map((line: object) => ({
      ...line,
      cost: null,
      margin: null,
    })),
    totals: {
      ...(totals as object),
      cost: null,
      margin: null,
      margin_percent: null,
    },
    has_cost_data: false,
  };
}

type KeyRule = (
  key: string,
  owner: Record<string, unknown>,
  ownerKey: string,
) => boolean;

/** The margin block of an invoice snapshot (margin scheme) repeats the Einstand and the VAT on the margin. */
const SNAPSHOT_MARGIN_KEYS: ReadonlySet<string> = new Set([
  'cost_basis',
  'margin_tax',
]);

/** AUT-4240: the actual value of a trade-in reads like the purchase price. */
const PURCHASE_PRICE_KEYS: ReadonlySet<string> = new Set([
  'purchase_price',
  'trade_in_actual_value',
]);

/** `purchase_price` is the vehicle purchase price, except on `trade_in_purchase` (the allowance) and allowed drafts. */
function isRawCost(keepDraftPrice: boolean): KeyRule {
  return (key, owner, ownerKey) => {
    if (ownerKey === 'margin' && SNAPSHOT_MARGIN_KEYS.has(key)) return true;
    // AUT-4544: the expected price of a vehicle order is for whoever records purchases, too.
    if (key === 'expected_purchase_price_net') return !keepDraftPrice;
    if (!PURCHASE_PRICE_KEYS.has(key)) {
      return EINSTAND_KEYS.has(key) || LABOR_RATE_KEYS.has(key);
    }
    if (ownerKey === 'trade_in_purchase') return false;
    return !(keepDraftPrice && owner.status === 'DRAFT');
  };
}

/** Keys that carry purchase cost or margin, wherever they sit in a vehicle-stock response. */
const COST_KEYS: ReadonlySet<string> = new Set([
  'stock_cost_basis',
  'cost_basis',
  'cost_basis_preview',
  'margin_vat_preview',
  'purchase_price_preview',
  'purchase_price_snapshot',
  'cost_basis_snapshot',
  'margin_vat_snapshot',
  'ledger_entries',
  'calculated_profit',
  'missing_cost_count',
  'over_90_cost_basis',
  'page_calculated_profit_total',
  'gross_profit_preview',
  'gross_margin_eur',
  'input_vat_snapshot',
]);

/**
 * Projection for callers without `vehicle_stock.cost.read`: removes every cost/margin key at any depth.
 * `purchases[].purchase_price` is the vehicle's Einkaufspreis; the trade-in allowance (`trade_in_purchase`) stays.
 */
export function omitVehicleCost<T>(value: T): T {
  return strip(
    value,
    (key, _owner, ownerKey) =>
      COST_KEYS.has(key) ||
      (ownerKey === 'purchases' && PURCHASE_PRICE_KEYS.has(key)),
  ) as T;
}

/** Copies `value` without the keys `drop` selects; `ownerKey` is the key under which the owning object sits. */
function strip(
  value: unknown,
  drop: KeyRule,
  ownerKey = '',
  replace: (key: string, child: unknown) => unknown = (_key, child) => child,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => strip(item, drop, ownerKey, replace));
  }
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (drop(key, value, ownerKey)) continue;
    out[key] = strip(replace(key, child), drop, key, replace);
  }
  return out;
}

/** Whether `strip` would remove anything, so that other responses cost no permission lookup. */
function hasKey(value: unknown, match: KeyRule, ownerKey = ''): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => hasKey(item, match, ownerKey));
  }
  if (!isPlainObject(value)) return false;
  return Object.entries(value).some(
    ([key, child]) => match(key, value, ownerKey) || hasKey(child, match, key),
  );
}

/** Class instances (Date, Prisma.Decimal) are values, not containers. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

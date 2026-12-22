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

  /** Awaits `result` and removes cost/margin keys unless the caller holds the permission. */
  async project<P extends Promise<unknown>>(result: P): Promise<Awaited<P>> {
    const [value, allowed] = await Promise.all([result, this.canRead()]);
    return allowed ? value : omitVehicleCost(value);
  }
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
  'over_90_cost_basis',
  'page_calculated_profit_total',
]);

/**
 * Projection for callers without `vehicle_stock.cost.read`: removes every cost/margin key at any depth.
 * `purchases[].purchase_price` is the vehicle's Einkaufspreis; the trade-in allowance (`trade_in_purchase`) stays.
 */
export function omitVehicleCost<T>(value: T): T {
  return strip(value, false) as T;
}

function strip(value: unknown, inPurchases: boolean): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => strip(item, inPurchases));
  }
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (COST_KEYS.has(key)) continue;
    if (inPurchases && key === 'purchase_price') continue;
    out[key] = strip(child, key === 'purchases');
  }
  return out;
}

/** Class instances (Date, Prisma.Decimal) are values, not containers. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

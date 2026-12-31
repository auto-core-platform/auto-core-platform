import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
  Optional,
} from '@nestjs/common';
import { mergeMap, type Observable } from 'rxjs';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from './customer-read-access.js';
import { PermissionResolver } from './permission-resolver.js';

/** Response keys of stock endpoints that carry a purchase price or a value computed from it (AUT-3137). */
const PURCHASE_PRICE_KEYS: ReadonlySet<string> = new Set([
  'cost_price',
  'vendor_costs',
  // Ledger rows: unit cost and value of a booking.
  'cost_basis',
  'extended_value',
  // Stocktake lines.
  'unitCost',
  'unitCostSource',
  // External catalog hits.
  'costPriceEst',
  // Supplier/part cost history and requisition hints (S10).
  'last_cost',
  'last_cost_at',
  'suggestedUnitCost',
]);

/** Copies `value` without the purchase price keys at any depth. */
export function omitPurchasePrices<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => omitPurchasePrices(item)) as T;
  }
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !PURCHASE_PRICE_KEYS.has(key))
      .map(([key, child]) => [key, omitPurchasePrices(child)]),
  ) as T;
}

/** Class instances (Date, Prisma.Decimal) are values, not containers. */
function isPlainObject(value: unknown): value is object {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Whether the caller holds `stock.cost.read` (tenant-scoped). */
export function canReadPurchasePrices(
  tenantContext: TenantContextService,
  permissionResolver: PermissionResolver | undefined,
): Promise<boolean> {
  return callerHoldsPermission(
    tenantContext,
    permissionResolver,
    'stock.cost.read',
  );
}

/**
 * For stock, stocktake, sales order and catalog endpoints: purchase prices only for `stock.cost.read`.
 * Purchase orders, requisitions and supplier bills are not covered: whoever orders or records them needs the price.
 */
@Injectable()
export class PurchasePriceInterceptor implements NestInterceptor {
  constructor(
    private readonly tenantContext: TenantContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      mergeMap(async (body: unknown) => {
        const allowed = await canReadPurchasePrices(
          this.tenantContext,
          this.permissionResolver,
        );
        return allowed ? body : omitPurchasePrices(body);
      }),
    );
  }
}

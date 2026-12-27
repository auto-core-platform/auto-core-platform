import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { assertStockQuantityValid } from './stock-quantity-unit.js';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

type DecimalQuantity = Prisma.Decimal | number | string;
type AtpTransactionClient = PrismaService | Prisma.TransactionClient;

export interface AtpMutationParams {
  stockId: string;
  quantity: DecimalQuantity;
  /** Site of the stock when it is not the active site (pick release of an order from another authorized site). */
  siteId?: string;
}

export interface SaleAtpMutationParams extends AtpMutationParams {
  tenantId: string;
  siteId: string;
}

export interface AtpStockInput {
  id?: string;
  locationId?: string;
  quantity_on_hand: DecimalQuantity;
  quantity_reserved: DecimalQuantity;
}

export interface AtpTotals {
  quantityOnHand: Prisma.Decimal;
  quantityReserved: Prisma.Decimal;
  quantityAvailable: Prisma.Decimal;
  /** Set by `sumAtp` when a bin was reserved above on-hand and counted as available 0 (AUT-3123). */
  availabilityClamped?: boolean;
}

interface AtpContext {
  operation: string;
  stockId?: string;
  locationId?: string;
  tenantId?: string;
  siteId?: string;
  expected?: string;
  actual?: string;
}

interface AtpRequestContext {
  tenantId: string;
  siteId: string;
}

interface MutationStock {
  id: string;
  location_id: string;
  quantity_on_hand: Prisma.Decimal;
  quantity_reserved: Prisma.Decimal;
  catalog_item: { unit: string | null };
}

interface ActiveReservation {
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
}

const STOCK_SELECT = {
  id: true,
  location_id: true,
  quantity_on_hand: true,
  quantity_reserved: true,
} as const;

const RECONCILIATION_STOCK_SELECT = {
  ...STOCK_SELECT,
  catalog_item_id: true,
} as const;

/**
 * AUT-3363: moves the reserved quantity of one stock row for a sales order reservation. The caller holds the row
 * lock and has read the free quantity under it.
 */
export async function shiftReservedQuantity(
  tx: Prisma.TransactionClient,
  change: { tenantId: string; stockId: string; delta: Prisma.Decimal },
): Promise<void> {
  const { count } = await tx.inventoryStock.updateMany({
    where: {
      id: change.stockId,
      tenant_id: change.tenantId,
      ...(change.delta.lt(0)
        ? { quantity_reserved: { gte: change.delta.neg() } }
        : {}),
    },
    data: { quantity_reserved: { increment: change.delta } },
  });
  if (count === 0) {
    throw new ConflictException(
      `Reserved quantity of inventory stock ${change.stockId} changed concurrently`,
    );
  }
}

@Injectable()
export class AtpService {
  private readonly logger = new Logger(AtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async reserveOnHand(
    params: AtpMutationParams,
    prismaVal?: Prisma.TransactionClient,
  ): Promise<void> {
    const quantity = this.parsePositiveQuantity(params.quantity);
    const context = await this.getRequestContext(params.siteId);
    const tx = prismaVal ?? this.prisma;
    const stock = await this.findMutationStock(tx, params.stockId, context);
    assertStockQuantityValid({ unit: stock.catalog_item.unit, quantity });

    this.calculateAtp(stock, {
      operation: 'reserve_on_hand',
      stockId: stock.id,
      locationId: stock.location_id,
      ...context,
    });

    // eslint-disable-next-line no-restricted-syntax -- ADR-locked parameterized ATP mutation; every predicate is tenant and site qualified.
    const affectedRows = await tx.$executeRaw`
      UPDATE inventory_stocks AS stock
      SET quantity_reserved = quantity_reserved + ${quantity}
      FROM storage_locations AS location
      WHERE stock.id = ${params.stockId}
        AND stock.tenant_id = ${context.tenantId}
        AND stock.location_id = location.id
        AND location.tenant_id = ${context.tenantId}
        AND location.site_id = ${context.siteId}
        AND location.type NOT IN (${LocationType.staging_tote}::"LocationType", ${LocationType.in_transit}::"LocationType", ${LocationType.blocked}::"LocationType")
        AND stock.quantity_on_hand - stock.quantity_reserved >= ${quantity}
    `;

    if (affectedRows === 0) {
      throw new ConflictException(
        `Insufficient ATP for inventory stock ${params.stockId}`,
      );
    }
  }

  async releaseOnHand(
    params: AtpMutationParams,
    prismaVal?: Prisma.TransactionClient,
  ): Promise<void> {
    const quantity = this.parsePositiveQuantity(params.quantity);
    const context = await this.getRequestContext(params.siteId);
    const tx = prismaVal ?? this.prisma;
    const stock = await this.findMutationStock(tx, params.stockId, context);

    this.calculateAtp(stock, {
      operation: 'release_on_hand',
      stockId: stock.id,
      locationId: stock.location_id,
      ...context,
    });

    // eslint-disable-next-line no-restricted-syntax -- ADR-locked parameterized ATP mutation; every predicate is tenant and site qualified.
    const affectedRows = await tx.$executeRaw`
      UPDATE inventory_stocks AS stock
      SET quantity_reserved = quantity_reserved - ${quantity}
      FROM storage_locations AS location
      WHERE stock.id = ${params.stockId}
        AND stock.tenant_id = ${context.tenantId}
        AND stock.location_id = location.id
        AND location.tenant_id = ${context.tenantId}
        AND location.site_id = ${context.siteId}
        AND location.type NOT IN (${LocationType.staging_tote}::"LocationType", ${LocationType.in_transit}::"LocationType", ${LocationType.blocked}::"LocationType")
        AND stock.quantity_reserved >= ${quantity}
    `;

    if (affectedRows === 0) {
      throw new ConflictException(
        `Cannot release more than reserved quantity for inventory stock ${params.stockId}`,
      );
    }
  }

  /**
   * AUT-3548: reserves or releases several bins of one site, one write per
   * distinct quantity, so a stock transfer costs the same for 2 and for 10 lines.
   * Callers hold the stock-row locks and have checked the free quantity under them.
   */
  async changeReservedMany(
    direction: 'reserve' | 'release',
    changes: ReadonlyArray<{ stockId: string; quantity: DecimalQuantity }>,
    siteId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const { tenantId } = await this.getRequestContext(siteId);
    const stockIdsByQuantity = new Map<string, string[]>();
    for (const change of changes) {
      const quantity = this.parsePositiveQuantity(change.quantity).toString();
      const ids = stockIdsByQuantity.get(quantity) ?? [];
      stockIdsByQuantity.set(quantity, [...ids, change.stockId]);
    }
    for (const [quantity, ids] of stockIdsByQuantity) {
      const { count } = await tx.inventoryStock.updateMany({
        where: {
          id: { in: ids },
          tenant_id: tenantId,
          site_id: siteId,
          ...(direction === 'release'
            ? { quantity_reserved: { gte: quantity } }
            : {}),
        },
        data: {
          quantity_reserved:
            direction === 'reserve'
              ? { increment: quantity }
              : { decrement: quantity },
        },
      });
      if (count !== ids.length) {
        throw new ConflictException(
          `Cannot ${direction} the reserved quantity of the stock`,
        );
      }
    }
  }

  async deductOnHandForSale(
    params: SaleAtpMutationParams,
    prismaVal?: Prisma.TransactionClient,
  ): Promise<void> {
    const quantity = this.parsePositiveQuantity(params.quantity);
    const tx = prismaVal ?? this.prisma;
    const stock = await this.findMutationStock(tx, params.stockId, {
      tenantId: params.tenantId,
      siteId: params.siteId,
    });
    assertStockQuantityValid({ unit: stock.catalog_item.unit, quantity });

    this.calculateAtp(stock, {
      operation: 'deduct_on_hand_for_sale',
      stockId: stock.id,
      locationId: stock.location_id,
      tenantId: params.tenantId,
      siteId: params.siteId,
    });

    // eslint-disable-next-line no-restricted-syntax -- ADR-locked parameterized ATP mutation; every predicate is tenant and site qualified.
    const affectedRows = await tx.$executeRaw`
      UPDATE inventory_stocks AS stock
      SET quantity_on_hand = quantity_on_hand - ${quantity}
      FROM storage_locations AS location
      WHERE stock.id = ${params.stockId}
        AND stock.tenant_id = ${params.tenantId}
        AND stock.location_id = location.id
        AND location.tenant_id = ${params.tenantId}
        AND location.site_id = ${params.siteId}
        AND location.type NOT IN (${LocationType.staging_tote}::"LocationType", ${LocationType.in_transit}::"LocationType", ${LocationType.blocked}::"LocationType")
        AND stock.quantity_on_hand - stock.quantity_reserved >= ${quantity}
    `;

    if (affectedRows === 0) {
      throw new ConflictException(
        `Insufficient ATP for inventory stock ${params.stockId}`,
      );
    }
  }

  async reconcileStock(
    stockId: string,
    prismaVal?: Prisma.TransactionClient,
    siteId?: string,
  ): Promise<void> {
    const context = await this.getRequestContext(siteId);
    const tx = prismaVal ?? this.prisma;
    const stock = await tx.inventoryStock.findFirst({
      where: this.buildStockWhere(stockId, context),
      select: RECONCILIATION_STOCK_SELECT,
    });

    if (!stock) {
      throw new BadRequestException(
        `Inventory stock ${stockId} is not available in the active site`,
      );
    }

    this.calculateAtp(stock, {
      operation: 'reconcile_stock',
      stockId: stock.id,
      locationId: stock.location_id,
      ...context,
    });

    const activeReservations = await tx.partsReservation.findMany({
      where: {
        tenant_id: context.tenantId,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: stock.location_id,
        location: {
          tenant_id: context.tenantId,
          site_id: context.siteId,
        },
        workshop_task_line_item: {
          tenant_id: context.tenantId,
          catalog_item_id: stock.catalog_item_id,
          workshop_task: {
            tenant_id: context.tenantId,
            workshop_order: {
              tenant_id: context.tenantId,
              site_id: context.siteId,
            },
          },
        },
      },
      select: { quantity: true, quantity_received: true },
    });

    const reservedByWorkshop = activeReservations.reduce(
      (sum, reservation) =>
        sum.add(this.getRemainingReservationCommitment(reservation)),
      new Prisma.Decimal(0),
    );
    const reservedBySlices = reservedByWorkshop
      .add(await this.sumOpenSalesPicks(tx, context, stock))
      .add(await this.sumSalesReservations(tx, context, stock))
      .add(await this.sumOpenTransferReservations(tx, context, stock));
    const cachedReserved = new Prisma.Decimal(stock.quantity_reserved);

    if (!cachedReserved.equals(reservedBySlices)) {
      this.logInvariantFailure({
        operation: 'reconcile_stock',
        stockId: stock.id,
        locationId: stock.location_id,
        tenantId: context.tenantId,
        siteId: context.siteId,
        expected: reservedBySlices.toString(),
        actual: cachedReserved.toString(),
      });
      throw new InternalServerErrorException(
        `Inventory reservation invariant failed for stock ${stock.id}`,
      );
    }
  }

  /** Open sales picks (ADR-0044 section 10) hold stock reserved on the pick location. */
  private async sumOpenSalesPicks(
    tx: AtpTransactionClient,
    context: AtpRequestContext,
    stock: { location_id: string; catalog_item_id: string },
  ): Promise<Prisma.Decimal> {
    const totals = await tx.salesOrderItemPick.aggregate({
      where: {
        tenant_id: context.tenantId,
        site_id: context.siteId,
        pick_location_id: stock.location_id,
        catalog_item_id: stock.catalog_item_id,
      },
      _sum: {
        quantity: true,
        released_quantity: true,
        consumed_quantity: true,
      },
    });
    return new Prisma.Decimal(totals._sum.quantity ?? 0)
      .sub(totals._sum.released_quantity ?? 0)
      .sub(totals._sum.consumed_quantity ?? 0);
  }

  /** AUT-3548: approved, not yet shipped stock transfers hold their source bins. */
  private async sumOpenTransferReservations(
    tx: AtpTransactionClient,
    context: AtpRequestContext,
    stock: { location_id: string; catalog_item_id: string },
  ): Promise<Prisma.Decimal> {
    const totals = await tx.stockTransferReservation.aggregate({
      where: {
        tenant_id: context.tenantId,
        site_id: context.siteId,
        location_id: stock.location_id,
        catalog_item_id: stock.catalog_item_id,
        released_at: null,
      },
      _sum: { quantity: true },
    });
    return new Prisma.Decimal(totals._sum.quantity ?? 0);
  }

  /** Confirmed sales order lines hold stock on their bin (AUT-3363). */
  private async sumSalesReservations(
    tx: AtpTransactionClient,
    context: AtpRequestContext,
    stock: { location_id: string; catalog_item_id: string },
  ): Promise<Prisma.Decimal> {
    const totals = await tx.salesOrderItemReservation.aggregate({
      where: {
        tenant_id: context.tenantId,
        site_id: context.siteId,
        location_id: stock.location_id,
        catalog_item_id: stock.catalog_item_id,
      },
      _sum: { quantity: true },
    });
    return new Prisma.Decimal(totals._sum.quantity ?? 0);
  }

  calculateAtp(stock: AtpStockInput, context: AtpContext): AtpTotals {
    const quantityOnHand = new Prisma.Decimal(stock.quantity_on_hand);
    const quantityReserved = new Prisma.Decimal(stock.quantity_reserved);
    const quantityAvailable = quantityOnHand.sub(quantityReserved);

    if (quantityAvailable.lt(0)) {
      this.logInvariantFailure({
        ...context,
        stockId: stock.id ?? context.stockId,
        locationId: stock.locationId ?? context.locationId,
        actual: quantityAvailable.toString(),
      });
      throw new InternalServerErrorException(
        'Inventory ATP invariant failed: quantity available is negative',
      );
    }

    return {
      quantityOnHand,
      quantityReserved,
      quantityAvailable,
    };
  }

  /**
   * Read-side totals (list, detail, availability). A bin whose reserved quantity exceeds
   * on-hand counts as available 0 and is logged, so one bad row never fails the whole read (AUT-3123).
   */
  sumAtp(stocks: readonly AtpStockInput[], context: AtpContext): AtpTotals {
    return stocks.reduce(
      (totals, stock) => {
        const stockContext = {
          ...context,
          stockId: stock.id ?? context.stockId,
          locationId: stock.locationId ?? context.locationId,
        };
        const quantityOnHand = new Prisma.Decimal(stock.quantity_on_hand);
        const quantityReserved = new Prisma.Decimal(stock.quantity_reserved);
        const raw = quantityOnHand.sub(quantityReserved);
        if (raw.lt(0)) {
          this.logInvariantFailure({
            ...stockContext,
            actual: raw.toString(),
          });
        }

        return {
          quantityOnHand: totals.quantityOnHand.add(quantityOnHand),
          quantityReserved: totals.quantityReserved.add(quantityReserved),
          quantityAvailable: totals.quantityAvailable.add(
            Prisma.Decimal.max(raw, 0),
          ),
          availabilityClamped: totals.availabilityClamped || raw.lt(0),
        };
      },
      {
        quantityOnHand: new Prisma.Decimal(0),
        quantityReserved: new Prisma.Decimal(0),
        quantityAvailable: new Prisma.Decimal(0),
        availabilityClamped: false,
      } as AtpTotals,
    );
  }

  private async getRequestContext(
    siteOverride?: string,
  ): Promise<AtpRequestContext> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = siteOverride ?? (await this.siteContext.getSiteId());
    return { tenantId, siteId };
  }

  private async findMutationStock(
    tx: AtpTransactionClient,
    stockId: string,
    context: AtpRequestContext,
  ): Promise<MutationStock> {
    const stock = await tx.inventoryStock.findFirst({
      where: this.buildStockWhere(stockId, context),
      select: { ...STOCK_SELECT, catalog_item: { select: { unit: true } } },
    });

    if (!stock) {
      throw new BadRequestException(
        `Inventory stock ${stockId} is not available in the active site`,
      );
    }

    return stock;
  }

  private buildStockWhere(stockId: string, context: AtpRequestContext) {
    return {
      id: stockId,
      tenant_id: context.tenantId,
      location: {
        tenant_id: context.tenantId,
        site_id: context.siteId,
        type: {
          notIn: [
            LocationType.staging_tote,
            LocationType.in_transit,
            LocationType.blocked,
          ],
        },
      },
    };
  }

  private parsePositiveQuantity(quantity: DecimalQuantity): Prisma.Decimal {
    const parsedQuantity = new Prisma.Decimal(quantity);
    if (parsedQuantity.lte(0)) {
      throw new BadRequestException('ATP quantity must be greater than zero');
    }
    return parsedQuantity;
  }

  private getRemainingReservationCommitment(
    reservation: ActiveReservation,
  ): Prisma.Decimal {
    const quantity = new Prisma.Decimal(reservation.quantity);
    const quantityReceived = new Prisma.Decimal(reservation.quantity_received);

    if (
      quantity.isNegative() ||
      quantityReceived.isNegative() ||
      quantityReceived.greaterThan(quantity)
    ) {
      throw new InternalServerErrorException(
        'Parts reservation invariant failed: counters must be non-negative and received quantity cannot exceed reserved quantity',
      );
    }

    return quantity.sub(quantityReceived);
  }

  private logInvariantFailure(context: AtpContext): void {
    this.logger.error(
      JSON.stringify({
        type: 'inventory_invariant_failure',
        invariant:
          context.operation === 'reconcile_stock'
            ? 'quantity_reserved_reconciliation'
            : 'atp_negative',
        ...context,
      }),
    );
  }
}

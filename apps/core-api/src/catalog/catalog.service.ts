import { PermissionResolver } from '../permissions/permission-resolver.js';
import { canReadPurchasePrices } from '../permissions/purchase-price-visibility.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  loadVehicleMakeKey,
  type VehicleMakeKey,
} from '../vehicle/vehicle-make-brand.js';
import {
  loadTenantAwMinutes,
  resolveAwMinutes,
} from '../labor/labor-aw-hours.js';
import {
  buildMakeBrandWhere,
  loadFitmentsByOperation,
  pickLaborTime,
  fixedPriceField,
} from '../labor/labor-resolve.helpers.js';
import {
  findLaborOperationMatches,
  inIdOrder,
  rankByRelevance,
} from '../labor/labor-operation-match.js';
import { catalogCodeWhere } from '../inventory/catalog-code-match.js';
import { inventoryTermWhere } from '../inventory/inventory-search-where.js';
import { withStandardHours } from '../labor/labor-time-hours.js';
import {
  discontinuedMark,
  onlyVisibleCatalogItems,
} from '../inventory/catalog-item-lifecycle.js';

const SEARCH_LIMIT = 20;

/** Stock articles match like in the warehouse list: name, SKU with or without separators, brand, EAN, OEM. */
function buildCatalogItemSearchFilter(
  query: string,
): Prisma.CatalogItemWhereInput {
  return { OR: [inventoryTermWhere(query), ...catalogCodeWhere(query)] };
}

function buildFitmentFilter(
  makes: string[],
  model: string,
  year: number,
  engineCode?: string | null,
): Prisma.LaborFitmentWhereInput {
  return {
    make: { in: makes, mode: Prisma.QueryMode.insensitive },
    model: { equals: model, mode: Prisma.QueryMode.insensitive },
    AND: [
      {
        OR: [{ year_from: null }, { year_from: { lte: year } }],
      },
      {
        OR: [{ year_to: null }, { year_to: { gte: year } }],
      },
      ...(engineCode
        ? [
            {
              OR: [
                { engine_code: null },
                {
                  engine_code: {
                    equals: engineCode,
                    mode: Prisma.QueryMode.insensitive,
                  },
                },
              ],
            },
          ]
        : []),
    ],
  };
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Optional()
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async search(query: string, workshopOrderId: string, makeBrandId?: number) {
    const tenantId = await this.tenantContext.getTenantId();
    const { trimmedQuery, trimmedWorkshopOrderId } = this.validateSearchInput(
      query,
      workshopOrderId,
    );

    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.fetchVehicleForOrder(
      tenantId,
      siteId,
      trimmedWorkshopOrderId,
    );
    const makeKey = await loadVehicleMakeKey(this.prisma, tenantId);
    const { laborOperations, codeGrades, masterParts, catalogItems } =
      await this.querySearchEntities(
        tenantId,
        siteId,
        trimmedQuery,
        { ...vehicle, makeKey },
        makeBrandId ?? vehicle.make_brand_id,
      );

    const partResults = this.transformPartResults(catalogItems, masterParts);
    const awMinutes = await resolveAwMinutes(
      this.prisma,
      tenantId,
      vehicle.id,
      await loadTenantAwMinutes(this.prisma, tenantId),
    );
    const fitmentsByOperation = await loadFitmentsByOperation(
      this.prisma,
      tenantId,
      laborOperations.map((operation) => operation.id),
    );
    const labor = laborOperations
      .map((operation) => {
        const time = withStandardHours(
          pickLaborTime(
            operation.standard_aw,
            fitmentsByOperation.get(operation.id) ?? [],
            { ...vehicle, makeKey },
          ),
          awMinutes,
        );
        return {
          id: operation.id,
          code: operation.code,
          description: operation.description,
          ...time,
          hourlyRate: Number(operation.hourly_rate),
          ...fixedPriceField(operation),
          categoryName: operation.category?.name ?? null,
        };
      })
      .sort(
        (a, b) =>
          (codeGrades.get(b.id) ?? 0) - (codeGrades.get(a.id) ?? 0) ||
          Number(b.timeSource !== 'OPERATION') -
            Number(a.timeSource !== 'OPERATION'),
      );

    // AUT-3137: the search also feeds the MCP read, so the price is blanked here.
    const mayReadCost = await canReadPurchasePrices(
      this.tenantContext,
      this.permissionResolver,
    );

    return {
      labor,
      parts: mayReadCost
        ? partResults
        : partResults.map((part) => ({ ...part, costPrice: null })),
      meta: {
        laborCount: labor.length,
        partCount: partResults.length,
        limit: SEARCH_LIMIT,
      },
    };
  }

  private validateSearchInput(query: string, workshopOrderId: string) {
    const trimmedQuery = query?.trim() ?? '';
    const trimmedWorkshopOrderId = workshopOrderId?.trim() ?? '';
    if (!trimmedQuery) {
      throw new BadRequestException('q is required');
    }
    if (!trimmedWorkshopOrderId) {
      throw new BadRequestException('workshopOrderId is required');
    }
    return { trimmedQuery, trimmedWorkshopOrderId };
  }

  private async fetchVehicleForOrder(
    tenantId: string,
    siteId: string,
    workshopOrderId: string,
  ) {
    const workshopOrder = await this.prisma.workshopOrder.findFirst({
      where: { id: workshopOrderId, tenant_id: tenantId, site_id: siteId },
      select: {
        vehicle: {
          select: {
            id: true,
            make: true,
            model: true,
            year: true,
            engine_code: true,
            make_brand_id: true,
          },
        },
      },
    });

    if (!workshopOrder?.vehicle) {
      throw new NotFoundException(
        `Workshop order ${workshopOrderId} was not found`,
      );
    }

    return workshopOrder.vehicle;
  }

  /**
   * Stored fitment makes that name the vehicle's make, the same comparison labor
   * time resolution uses ("VW" / "Volkswagen" spellings).
   */
  private async resolvePartFitmentMakes(
    vehicleMake: string,
    makeKey: VehicleMakeKey,
  ) {
    const wanted = makeKey(vehicleMake);
    const stored = await this.prisma.partFitment.findMany({
      distinct: ['make'],
      select: { make: true },
    });
    const matches = stored
      .map((row) => row.make)
      .filter((make) => makeKey(make) === wanted);
    return matches.length > 0 ? matches : [vehicleMake];
  }

  private async querySearchEntities(
    tenantId: string,
    siteId: string,
    query: string,
    vehicle: {
      make: string;
      model: string;
      year: number;
      engine_code: string | null;
      makeKey: VehicleMakeKey;
    },
    makeBrandId: number | null,
  ) {
    const makeWhere = buildMakeBrandWhere(makeBrandId);
    const partMakes = await this.resolvePartFitmentMakes(
      vehicle.make,
      vehicle.makeKey,
    );
    const partFitmentFilter: Prisma.PartFitmentWhereInput = buildFitmentFilter(
      partMakes,
      vehicle.model,
      vehicle.year,
      vehicle.engine_code,
    ) as Prisma.PartFitmentWhereInput;

    const [labor, masterParts, catalogItems] = await Promise.all([
      this.queryLaborOperations(tenantId, query, makeWhere),
      this.prisma.masterPart.findMany({
        where: {
          AND: [
            {
              OR: [
                {
                  supplier_part_number: {
                    contains: escapeLike(query),
                    mode: 'insensitive',
                  },
                },
                {
                  oem_number: {
                    contains: escapeLike(query),
                    mode: 'insensitive',
                  },
                },
                {
                  description: {
                    contains: escapeLike(query),
                    mode: 'insensitive',
                  },
                },
                {
                  brand: {
                    contains: escapeLike(query),
                    mode: 'insensitive',
                  },
                },
              ],
            },
            {
              OR: [
                { fitments: { some: partFitmentFilter } },
                { fitments: { none: {} } },
              ],
            },
          ],
        },
        orderBy: [{ supplier_part_number: 'asc' }],
        take: SEARCH_LIMIT,
      }),
      this.prisma.catalogItem.findMany({
        where: onlyVisibleCatalogItems(tenantId, {
          tenant_id: tenantId,
          ...buildCatalogItemSearchFilter(query),
        }),
        select: {
          id: true,
          sku: true,
          name: true,
          cost_price: true,
          deactivated_at: true,
          retail_price: true,
          brand: {
            select: {
              name: true,
            },
          },
          stocks: {
            where: {
              tenant_id: tenantId,
              location: {
                tenant_id: tenantId,
                site_id: siteId,
                type: {
                  notIn: [
                    LocationType.staging_tote,
                    LocationType.in_transit,
                    LocationType.blocked,
                  ],
                },
              },
            },
            select: {
              quantity_on_hand: true,
              quantity_reserved: true,
              location: {
                select: {
                  code: true,
                  type: true,
                  deletedAt: true,
                },
              },
            },
            orderBy: [{ location: { code: 'asc' } }],
          },
        },
        orderBy: [{ sku: 'asc' }],
        take: SEARCH_LIMIT,
      }),
    ]);

    return { ...labor, masterParts, catalogItems };
  }

  private async queryLaborOperations(
    tenantId: string,
    query: string,
    makeWhere: ReturnType<typeof buildMakeBrandWhere>,
  ) {
    const matches = rankByRelevance(
      await findLaborOperationMatches(this.prisma, {
        where: {
          tenant_id: tenantId,
          is_active: true,
          ...(makeWhere ? { AND: [makeWhere] } : {}),
        },
        query,
        withCategory: true,
      }),
    ).slice(0, SEARCH_LIMIT);
    const ids = matches.map((match) => match.id);
    const rows = await this.prisma.laborOperation.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        code: true,
        description: true,
        standard_aw: true,
        hourly_rate: true,
        fixed_price_net: true,
        fixed_price_follows_price_group: true,
        category: { select: { name: true } },
      },
    });
    return {
      laborOperations: inIdOrder(ids, rows),
      codeGrades: new Map(matches.map((match) => [match.id, match.codeGrade])),
    };
  }

  private transformPartResults(
    catalogItems: Array<{
      id: string;
      sku: string;
      name: string;
      cost_price: Prisma.Decimal | null;
      deactivated_at?: Date | null;
      retail_price: Prisma.Decimal;
      brand: { name: string } | null;
      stocks: Array<{
        quantity_on_hand: Prisma.Decimal;
        quantity_reserved: Prisma.Decimal;
        location: {
          code: string;
          type: LocationType;
          deletedAt: Date | null;
        };
      }>;
    }>,
    masterParts: Array<{
      id: string;
      supplier_part_number: string;
      oem_number: string | null;
      description: string;
      brand: string;
    }>,
  ) {
    const partResults: Array<{
      id: string;
      catalogItemId: string | null;
      supplierPartNumber: string;
      oemNumber: string | null;
      description: string;
      brand: string | null;
      quantityOnHand: number;
      quantityFree: number;
      binLocation: string | null;
      costPrice: number | null;
      retailPrice: number | null;
      discontinued?: boolean;
    }> = [];
    const seenPartNumbers = new Set<string>();

    for (const item of catalogItems) {
      const normalizedSku = item.sku.toLowerCase();
      if (seenPartNumbers.has(normalizedSku)) {
        continue;
      }
      seenPartNumbers.add(normalizedSku);
      const quantityOnHand = item.stocks.reduce(
        (sum, stock) => sum + Number(stock.quantity_on_hand),
        0,
      );
      // Free as the reservation counts it: bins only, each at least 0.
      const quantityFree = item.stocks
        .filter(
          ({ location }) =>
            location.type === LocationType.bin && !location.deletedAt,
        )
        .reduce(
          (sum, stock) =>
            sum.add(
              Prisma.Decimal.max(
                stock.quantity_on_hand.sub(stock.quantity_reserved),
                0,
              ),
            ),
          new Prisma.Decimal(0),
        )
        .toNumber();
      const preferredLocation = item.stocks.find(
        (stock) => Number(stock.quantity_on_hand) > 0,
      );
      partResults.push({
        id: item.id,
        catalogItemId: item.id,
        supplierPartNumber: item.sku,
        oemNumber: null,
        description: item.name,
        ...discontinuedMark(item),
        brand: item.brand?.name ?? null,
        quantityOnHand,
        quantityFree,
        binLocation: preferredLocation?.location.code ?? null,
        costPrice: item.cost_price === null ? null : Number(item.cost_price),
        retailPrice: Number(item.retail_price),
      });
      if (partResults.length >= SEARCH_LIMIT) {
        return partResults;
      }
    }

    for (const part of masterParts) {
      const normalizedPartNumber = part.supplier_part_number.toLowerCase();
      if (seenPartNumbers.has(normalizedPartNumber)) {
        continue;
      }
      seenPartNumbers.add(normalizedPartNumber);
      partResults.push({
        id: part.id,
        catalogItemId: null,
        supplierPartNumber: part.supplier_part_number,
        oemNumber: part.oem_number,
        description: part.description,
        brand: part.brand,
        quantityOnHand: 0,
        quantityFree: 0,
        binLocation: null,
        costPrice: null,
        retailPrice: null,
      });
      if (partResults.length >= SEARCH_LIMIT) {
        break;
      }
    }

    return partResults;
  }
}

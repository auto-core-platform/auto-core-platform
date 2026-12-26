import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineType,
  VehicleSaleStatus,
  type VehicleSaleLine,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import {
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../../site/document-retarget.helpers.js';
import { SALE_STATE_CHANGED_MESSAGE } from '../vehicle-sale.guards.js';
import { isStandardSale } from '../vehicle-sale-tax.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import { assertValidTradeInAllowance } from '../vehicle-trade-in.js';
import { VehicleSaleService } from '../vehicle-sale.service.js';
import type {
  CreateVehicleSaleLineDto,
  PatchVehicleSaleLineDto,
} from '../dto/vehicle-sale-line.dto.js';
import { linesStandardOnly } from './vehicle-sale-line.guards.js';
import { findSaleLines, writeVehicleLine } from './vehicle-sale-line.store.js';
import {
  VEHICLE_SALE_LINE_INVALID,
  assertDiscountsFit,
  assertLineAmount,
  lineTotalGross,
  salePriceOfLines,
} from './vehicle-sale-line.rules.js';

export const VEHICLE_SALE_LINE_NOT_FOUND = 'VEHICLE_SALE_LINE_NOT_FOUND';

type LockedDraft = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  saleId: string;
  siteId: string;
  standard: boolean;
  tradeInPurchaseId: string | null;
  lines: VehicleSaleLine[];
};

function invalidLine(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: VEHICLE_SALE_LINE_INVALID,
    message,
  });
}

function requiredText(description: string): string {
  const text = description.trim();
  if (!text) throw invalidLine('A description is required.');
  return text;
}

function findLine(draft: LockedDraft, lineId: string): VehicleSaleLine {
  const line = draft.lines.find((row) => row.id === lineId);
  if (!line) {
    throw new NotFoundException({
      code: VEHICLE_SALE_LINE_NOT_FOUND,
      message: 'Position not found.',
    });
  }
  return line;
}

/** A discount is one amount on one position of this sale; without a choice it takes the car. */
function discountTarget(
  draft: LockedDraft,
  dto: CreateVehicleSaleLineDto,
): string | null {
  if (dto.line_type !== VehicleSaleLineType.DISCOUNT) return null;
  const target = dto.discount_target_line_id
    ? findLine(draft, dto.discount_target_line_id)
    : draft.lines.find(
        (line) => line.line_type === VehicleSaleLineType.VEHICLE,
      );
  if (!target) throw invalidLine('The discount has no position.');
  return target.id;
}

function lineAmounts(
  type: VehicleSaleLineType,
  quantity: Prisma.Decimal,
  unitPrice: Prisma.Decimal,
) {
  if (
    (type === VehicleSaleLineType.VEHICLE ||
      type === VehicleSaleLineType.DISCOUNT) &&
    !quantity.equals(1)
  ) {
    throw invalidLine('This position has no quantity.');
  }
  const total = lineTotalGross(quantity, unitPrice);
  assertLineAmount(total);
  return { quantity, unit_price_gross: unitPrice, total_gross: total };
}

/**
 * Positions of a draft sale. Every change runs under the row lock of the sale and writes `sale_price` and
 * `total_gross` again in the same transaction.
 */
@Injectable()
export class VehicleSaleLineService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly sales: VehicleSaleService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    sales: VehicleSaleService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.sales = sales;
  }

  add(saleId: string, dto: CreateVehicleSaleLineDto) {
    return this.change(saleId, async (draft) => {
      if (!draft.standard) throw linesStandardOnly();
      const { tx, tenantId, siteId } = draft;
      await tx.vehicleSaleLine.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_sale_id: saleId,
          line_type: dto.line_type,
          position: Math.max(...draft.lines.map((line) => line.position)) + 1,
          description: requiredText(dto.description),
          ...lineAmounts(
            dto.line_type,
            new Prisma.Decimal(dto.quantity ?? 1),
            new Prisma.Decimal(dto.unit_price_gross),
          ),
          tax_rate: await loadSiteVatRate(tx, tenantId, siteId),
          discount_target_line_id: discountTarget(draft, dto),
        },
      });
    });
  }

  update(saleId: string, lineId: string, dto: PatchVehicleSaleLineDto) {
    return this.change(saleId, async (draft) => {
      const line = findLine(draft, lineId);
      const isVehicle = line.line_type === VehicleSaleLineType.VEHICLE;
      // The car's price stays editable on a margin sale; every other position needs standard VAT.
      if (!isVehicle && !draft.standard) throw linesStandardOnly();
      await draft.tx.vehicleSaleLine.updateMany({
        where: { id: line.id, tenant_id: draft.tenantId },
        data: {
          description:
            isVehicle || dto.description === undefined
              ? undefined
              : requiredText(dto.description),
          ...lineAmounts(
            line.line_type,
            new Prisma.Decimal(dto.quantity ?? line.quantity),
            new Prisma.Decimal(dto.unit_price_gross ?? line.unit_price_gross),
          ),
        },
      });
    });
  }

  /** Removing a position takes its discount with it. */
  remove(saleId: string, lineId: string) {
    return this.change(saleId, async (draft) => {
      const line = findLine(draft, lineId);
      if (line.line_type === VehicleSaleLineType.VEHICLE) {
        throw invalidLine('The vehicle cannot be removed.');
      }
      await draft.tx.vehicleSaleLine.deleteMany({
        where: {
          tenant_id: draft.tenantId,
          vehicle_sale_id: draft.saleId,
          OR: [{ id: line.id }, { discount_target_line_id: line.id }],
        },
      });
    });
  }

  private async change(
    saleId: string,
    apply: (draft: LockedDraft) => Promise<void>,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    await this.prisma.$transaction(async (tx) => {
      const draft = await this.lockDraft(tx, tenantId, siteIds, saleId);
      await apply(draft);
      await this.writeTotals(draft);
    });
    return this.sales.findOne(saleId);
  }

  private async lockDraft(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteIds: string[],
    saleId: string,
  ): Promise<LockedDraft> {
    const where = {
      id: saleId,
      tenant_id: tenantId,
      site_id: { in: siteIds },
      vehicle: { is: { tenant_id: tenantId, site_id: { in: siteIds } } },
    };
    const found = await tx.vehicleSale.findFirst({ where });
    if (!found) {
      throw new NotFoundException(`Vehicle sale ${saleId} not found`);
    }
    const siteId = assertPersistedSiteId(
      found.site_id,
      'Vehicle sale site ownership is required',
    );
    // Same order as finalize and the trade-in: site first, then the sale row.
    await lockSitesAndAssertActive(tx, tenantId, [siteId]);
    const locked = await tx.vehicleSale.updateMany({
      where: {
        id: saleId,
        tenant_id: tenantId,
        site_id: siteId,
        status: VehicleSaleStatus.DRAFT,
      },
      data: { status: VehicleSaleStatus.DRAFT },
    });
    if (locked.count === 0) {
      throw new ConflictException(SALE_STATE_CHANGED_MESSAGE);
    }
    const sale = await tx.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: tenantId },
      include: { vehicle: true },
    });
    let lines = await findSaleLines(tx, tenantId, saleId);
    if (lines.length === 0) {
      await writeVehicleLine(tx, { tenantId, saleId, siteId }, sale.sale_price);
      lines = await findSaleLines(tx, tenantId, saleId);
    }
    return {
      tx,
      tenantId,
      saleId,
      siteId,
      standard: isStandardSale(sale.vehicle, sale.margin_waived),
      tradeInPurchaseId: sale.trade_in_purchase_id,
      lines,
    };
  }

  private async writeTotals(draft: LockedDraft): Promise<void> {
    const { tx, tenantId, saleId } = draft;
    const lines = await findSaleLines(tx, tenantId, saleId);
    assertDiscountsFit(lines);
    const total = salePriceOfLines(lines);
    assertLineAmount(total);
    if (draft.tradeInPurchaseId) {
      const tradeIn = await tx.vehiclePurchase.findFirst({
        where: {
          id: draft.tradeInPurchaseId,
          tenant_id: tenantId,
          site_id: draft.siteId,
        },
      });
      if (tradeIn) {
        assertValidTradeInAllowance(tradeIn.purchase_price, total);
      }
    }
    await tx.vehicleSale.updateMany({
      where: { id: saleId, tenant_id: tenantId },
      data: { sale_price: total, total_gross: total },
    });
  }
}

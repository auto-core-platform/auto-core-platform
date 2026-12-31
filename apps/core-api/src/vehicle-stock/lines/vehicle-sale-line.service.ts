import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { LedgerService } from '../../inventory/ledger.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import { assertValidTradeInAllowance } from '../vehicle-trade-in.js';
import { VehicleSaleService } from '../vehicle-sale.service.js';
import type {
  CreateVehicleSaleLineDto,
  PatchVehicleSaleLineDto,
} from '../dto/vehicle-sale-line.dto.js';
import { linesStandardOnly } from './vehicle-sale-line.guards.js';
import { findSaleLines } from './vehicle-sale-line.store.js';
import { lockSaleDraft, type LockedDraft } from './vehicle-sale-draft-lock.js';
import {
  internalOrderDecisionRequired,
  internalOrderOf,
  lineInInternalOrder,
  removeFromInternalOrder,
  type InternalOrderResolution,
} from './vehicle-sale-internal-order.js';
import {
  VEHICLE_SALE_LINE_INVALID,
  assertDiscountsFit,
  assertLineAmount,
  lineTotalGross,
  salePriceOfLines,
  totalGrossOfLines,
} from './vehicle-sale-line.rules.js';
import {
  lineTaxColumns,
  type LineTaxRequest,
} from './vehicle-sale-line.pass-through.js';
import {
  findAuditActorId,
  recordPassThroughLineAdded,
} from '../vehicle-sale.audit.js';

export const VEHICLE_SALE_LINE_NOT_FOUND = 'VEHICLE_SALE_LINE_NOT_FOUND';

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

function findLine(draft: LockedDraft, lineId: string) {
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

/** Only an accessory can be an article of the parts store. */
async function catalogItemOfLine(
  draft: LockedDraft,
  dto: CreateVehicleSaleLineDto,
): Promise<string | null> {
  if (!dto.catalog_item_id) return null;
  if (dto.line_type !== VehicleSaleLineType.ACCESSORY) {
    throw invalidLine('Only an accessory can be an article.');
  }
  const found = await draft.tx.catalogItem.count({
    where: { id: dto.catalog_item_id, tenant_id: draft.tenantId },
  });
  if (found === 0) throw invalidLine('The article was not found.');
  return dto.catalog_item_id;
}

/** The internal order does not follow a changed quantity, so it stays as long as the line is on one. */
function assertQuantityFree(
  line: LockedDraft['lines'][number],
  quantity: number | undefined,
) {
  if (quantity === undefined || line.quantity.equals(quantity)) return;
  if (internalOrderOf(line.workshop_task_line_item)) {
    throw lineInInternalOrder();
  }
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
  private readonly atp: AtpService;
  private readonly ledger: LedgerService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    sales: VehicleSaleService,
    atp: AtpService,
    ledger: LedgerService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.sales = sales;
    this.atp = atp;
    this.ledger = ledger;
  }

  add(saleId: string, dto: CreateVehicleSaleLineDto) {
    return this.change(saleId, async (draft) => {
      if (!draft.standard) throw linesStandardOnly();
      const { tx, tenantId, siteId } = draft;
      const added = await tx.vehicleSaleLine.create({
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
          ...(await this.taxColumns(
            draft,
            dto.line_type,
            dto.tax_rule ?? VehicleSaleLineTaxRule.STANDARD,
            dto,
          )),
          discount_target_line_id: discountTarget(draft, dto),
          catalog_item_id: await catalogItemOfLine(draft, dto),
        },
      });
      await recordPassThroughLineAdded(tx, added);
    });
  }

  update(saleId: string, lineId: string, dto: PatchVehicleSaleLineDto) {
    return this.change(saleId, async (draft) => {
      const line = findLine(draft, lineId);
      const isVehicle = line.line_type === VehicleSaleLineType.VEHICLE;
      // NoVA is written by its own route, which keeps what the amount was made from.
      if (line.line_type === VehicleSaleLineType.NOVA) {
        throw invalidLine('Change NoVA through the NoVA position.');
      }
      // The car's price stays editable on a margin sale; every other position needs standard VAT.
      if (!isVehicle && !draft.standard) throw linesStandardOnly();
      assertQuantityFree(line, dto.quantity);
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
          ...(await this.changedTaxColumns(draft, line, dto)),
        },
      });
    });
  }

  /** Every change of money paid for the customer needs the confirmation again (AUT-4550). */
  private async changedTaxColumns(
    draft: LockedDraft,
    line: LockedDraft['lines'][number],
    dto: PatchVehicleSaleLineDto,
  ) {
    const rule = dto.tax_rule ?? line.tax_rule;
    const changesTax =
      dto.tax_rule !== undefined ||
      rule === VehicleSaleLineTaxRule.PASS_THROUGH;
    return changesTax
      ? this.taxColumns(draft, line.line_type, rule, dto, line)
      : {};
  }

  /** Removing a position takes its discount with it. */
  remove(
    saleId: string,
    lineId: string,
    internalOrder?: InternalOrderResolution,
  ) {
    return this.change(
      saleId,
      async (draft) => {
        const line = findLine(draft, lineId);
        if (line.line_type === VehicleSaleLineType.VEHICLE) {
          throw invalidLine('The vehicle cannot be removed.');
        }
        await this.letGoOfInternalOrder(draft, line, internalOrder);
        await draft.tx.vehicleSaleLine.deleteMany({
          where: {
            tenant_id: draft.tenantId,
            vehicle_sale_id: draft.saleId,
            OR: [{ id: line.id }, { discount_target_line_id: line.id }],
          },
        });
      },
      internalOrder === 'remove',
    );
  }

  private async taxColumns(
    draft: LockedDraft,
    type: VehicleSaleLineType,
    rule: VehicleSaleLineTaxRule,
    request: LineTaxRequest,
    stored?: LockedDraft['lines'][number],
  ) {
    const { tx, tenantId, siteId } = draft;
    return lineTaxColumns(type, rule, request, {
      siteRate: await loadSiteVatRate(tx, tenantId, siteId),
      actorUserId:
        rule === VehicleSaleLineTaxRule.PASS_THROUGH
          ? ((await findAuditActorId(tx, this.tenantContext, tenantId)) ?? null)
          : null,
      storedReference: stored?.pass_through_reference ?? null,
    });
  }

  /** A line on an open internal order is only removed once the user says what happens there. */
  private async letGoOfInternalOrder(
    draft: LockedDraft,
    line: LockedDraft['lines'][number],
    resolution: InternalOrderResolution | undefined,
  ) {
    if (!internalOrderOf(line.workshop_task_line_item)?.open) return;
    if (!resolution) throw internalOrderDecisionRequired();
    if (resolution === 'keep') return;
    const { tx, tenantId, siteId, lockedTaskIds } = draft;
    await removeFromInternalOrder(
      {
        tx,
        tenantId,
        siteId,
        lockedTaskIds,
        atp: this.atp,
        ledger: this.ledger,
      },
      [line.workshop_task_line_item],
    );
  }

  /** One change of a draft's positions under the sale's row lock, with the totals written again. */
  async change(
    saleId: string,
    apply: (draft: LockedDraft) => Promise<void>,
    leavesInternalOrder = false,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    await this.prisma.$transaction(async (tx) => {
      const draft = await lockSaleDraft(
        tx,
        tenantId,
        siteIds,
        saleId,
        leavesInternalOrder,
      );
      await apply(draft);
      await this.writeTotals(draft);
    });
    return this.sales.findOne(saleId);
  }

  private async writeTotals(draft: LockedDraft): Promise<void> {
    const { tx, tenantId, saleId } = draft;
    const lines = await findSaleLines(tx, tenantId, saleId);
    assertDiscountsFit(lines);
    const total = salePriceOfLines(lines);
    const totalGross = totalGrossOfLines(lines);
    assertLineAmount(total);
    assertLineAmount(totalGross);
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
      data: { sale_price: total, total_gross: totalGross },
    });
  }
}

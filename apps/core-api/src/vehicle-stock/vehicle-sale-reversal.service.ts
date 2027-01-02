import { ACTIVE_AGAIN } from '../vehicle/lifecycle/vehicle-active-again.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CreditNoteStatus,
  Prisma,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehicleRecordSource,
  VehicleSaleStatus,
  VehicleStockStatus,
  InvoiceTaxMode,
} from '@prisma/client';
import type { VehicleSaleReversalStatusDto } from './dto/vehicle-sale-reversal-status.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  assertPersistedSiteId,
  lockSitesBeforeFinanceSettings,
} from '../site/document-retarget.helpers.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { VehicleSaleTradeInReturnService } from './vehicle-sale-trade-in-return.service.js';
import type { VehicleSaleTradeInChoice } from './dto/reverse-vehicle-sale.dto.js';
import { lockFinanceSettings } from '../finance/fiscal-lock.helpers.js';
import { reverseSaleCorrections } from './bills/vehicle-purchase-bill-take-back.js';
import { taxPurchasePriceOfSale } from './vehicle-cost.js';
import { SALE_STATE_CHANGED_MESSAGE } from './vehicle-sale.guards.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import {
  VEHICLE_SALE_REVERSAL_BLOCKED,
  findReversalBlock,
  type VehicleSaleReversalBlockedCode,
} from './vehicle-sale.reversal.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';
import { endLeasingPartiesInTx } from './financing/vehicle-sale-financing.parties.js';
import type { ClearedCustomFieldDto } from '../vehicle/dto/cleared-custom-field.dto.js';
import { withClearedCustomFields } from '../vehicle/vehicle-cleared-fields.js';

const BLOCKED_MESSAGES: Record<VehicleSaleReversalBlockedCode, string> = {
  VEHICLE_SALE_REVERSAL_NOT_INVOICED:
    'Only an invoiced vehicle sale can be reversed.',
  VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED:
    'The sale invoice is not fully credited.',
  VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK:
    'The vehicle was not sold from margin-scheme stock with a known cost basis.',
  VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD:
    'The vehicle no longer belongs to the buyer or was sold again.',
};

type VehicleSaleReversalStatus = VehicleSaleReversalStatusDto;

type TradeInOutcome = {
  tradeInChoice: VehicleSaleTradeInChoice;
  /** AUT-4240: excess still booked apart on the kept car, to correct by hand. */
  excessByHand: Prisma.Decimal | null;
  /** AUT-4284: receives the custom fields the removed owner clears. */
  cleared?: ClearedCustomFieldDto[];
};

/** Takes a vehicle back into stock after its sale invoice was fully credited. Never runs automatically. */
@Injectable()
export class VehicleSaleReversalService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly ledger: VehicleLedgerService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;
  private readonly tradeInReturn: VehicleSaleTradeInReturnService;

  // Fields are assigned in the body: cohesion analysis counts parameter-property constructors separately.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    ledger: VehicleLedgerService,
    auditService: AuditService,
    requestContext: RequestContextService,
    tradeInReturn: VehicleSaleTradeInReturnService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.ledger = ledger;
    this.auditService = auditService;
    this.requestContext = requestContext;
    this.tradeInReturn = tradeInReturn;
  }

  async getStatus(id: string): Promise<VehicleSaleReversalStatus> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.evaluate(this.prisma, id, tenantId, siteIds);
  }

  async reverse(
    id: string,
    tradeInChoice: VehicleSaleTradeInChoice = 'KEEP',
  ): Promise<
    VehicleSaleReversalStatus & {
      cleared_custom_fields?: ClearedCustomFieldDto[];
    }
  > {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const cleared: ClearedCustomFieldDto[] = [];
    const afterCommit = await this.prisma.$transaction(async (tx) => {
      const found = await this.loadSale(tx, id, tenantId, siteIds);
      const siteId = assertPersistedSiteId(
        found.site_id,
        'Vehicle sale site ownership is required',
      );
      const returnsCar =
        tradeInChoice === 'RETURN' && found.trade_in_purchase_id !== null;
      await lockSitesBeforeFinanceSettings(tx, tenantId, [siteId]);
      // A credit payout must not use the trade-in value meanwhile.
      if (returnsCar) await lockFinanceSettings(tx, tenantId);
      const current = await this.evaluate(tx, id, tenantId, siteIds);
      if (current.blockedCode) {
        throw new ConflictException({
          code: current.blockedCode,
          message: BLOCKED_MESSAGES[current.blockedCode],
        });
      }
      const excessByHand =
        tradeInChoice === 'KEEP'
          ? await this.tradeInReturn.keepCarTx(tx, found, tenantId, siteIds)
          : null;
      await this.applyReversal(tx, found, tenantId, siteId, {
        tradeInChoice,
        excessByHand,
        cleared,
      });
      return returnsCar
        ? this.tradeInReturn.returnCarTx(tx, found, tenantId, siteIds)
        : null;
    });
    await afterCommit?.();
    return withClearedCustomFields(await this.getStatus(id), cleared);
  }

  private async applyReversal(
    tx: Prisma.TransactionClient,
    sale: Awaited<ReturnType<VehicleSaleReversalService['loadSale']>>,
    tenantId: string,
    siteId: string,
    tradeIn: TradeInOutcome,
  ): Promise<void> {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.vehicleSale), {
      id: sale.id,
      tenantId,
      from: VehicleSaleStatus.INVOICED,
      to: VehicleSaleStatus.REVERSED,
      extraWhere: { site_id: siteId },
      conflictMessage: SALE_STATE_CHANGED_MESSAGE,
    });
    const takenBackAt = new Date();
    // AUT-4605, AUT-3589: a bill or cost entered after the sale comes back with the car.
    const corrected = await reverseSaleCorrections(tx, this.ledger, {
      tenantId,
      sale,
      takenBackAt,
    });
    const frozenPrice =
      sale.purchase_price_snapshot ??
      taxPurchasePriceOfSale(
        await this.ledger.listForVehicle(sale.vehicle_id, tx),
        sale.id,
      );
    const purchasePrice = frozenPrice?.add(corrected.billDifference) ?? null;
    const restored = await tx.vehicle.updateMany({
      where: {
        id: sale.vehicle_id,
        tenant_id: tenantId,
        inventory_role: VehicleInventoryRole.CUSTOMER,
        stock_status: null,
        // A leasing sale's main contact is the driver.
        customer_id: privatePartyId(sale),
      },
      data: {
        inventory_role:
          sale.inventory_role_snapshot ?? VehicleInventoryRole.USED,
        stock_status: VehicleStockStatus.IN_STOCK,
        ...ACTIVE_AGAIN,
        // Deliberate: the take-back is a new stock receipt, so Standzeit restarts.
        stock_received_at: takenBackAt,
        // The ADJUSTMENT row below adds the costs on top of the purchase price.
        stock_cost_basis: purchasePrice ?? new Prisma.Decimal(0),
      },
    });
    if (restored.count === 0) {
      throw new ConflictException({
        code: VEHICLE_SALE_REVERSAL_BLOCKED.vehicleResold,
        message: BLOCKED_MESSAGES.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD,
      });
    }
    // Dealer stock has no owner, as after a stock intake.
    await setOwnerInTx(
      tx,
      {
        ...partyWriteContext(tenantId),
        clearedCustomFields: tradeIn.cleared,
      },
      sale.vehicle_id,
      null,
      VehicleRecordSource.MANUAL,
    );
    if (sale.financing?.driver_customer_id) {
      await endLeasingPartiesInTx(
        tx,
        partyWriteContext(tenantId),
        sale.vehicle_id,
      );
    }
    const saleEntry = await tx.vehicleLedgerEntry.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_sale_id: sale.id,
        entry_type: VehicleLedgerEntryType.SALE,
        reversal_of_id: null,
      },
      select: { id: true },
    });
    await this.ledger.append(
      {
        vehicleId: sale.vehicle_id,
        entryType: VehicleLedgerEntryType.SALE,
        amount: sale.sale_price,
        vehicleSaleId: sale.id,
        reversalOfId: saleEntry?.id,
        postingDate: takenBackAt,
        notes: 'Reversed by full credit note (AUT-2946)',
      },
      tx,
    );
    await this.carryBackIntoStock(
      tx,
      sale,
      {
        purchasePrice,
        corrected: corrected.billDifference.add(corrected.lateCost),
      },
      takenBackAt,
    );
    await this.recordReversalAudit(tx, sale, tenantId, tradeIn);
  }

  private async recordReversalAudit(
    tx: Prisma.TransactionClient,
    sale: Awaited<ReturnType<VehicleSaleReversalService['loadSale']>>,
    tenantId: string,
    { tradeInChoice, excessByHand }: TradeInOutcome,
  ): Promise<void> {
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: sale.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before: { status: VehicleSaleStatus.INVOICED },
        after: {
          status: VehicleSaleStatus.REVERSED,
          stock_cost_basis: sale.cost_basis_snapshot?.toFixed(2) ?? null,
          input_vat: sale.input_vat_snapshot?.toFixed(2) ?? null,
          ...(sale.trade_in_purchase_id ? { trade_in: tradeInChoice } : {}),
          ...(excessByHand
            ? { trade_in_excess_by_hand: excessByHand.toFixed(2) }
            : {}),
        },
        diff: { status: VehicleSaleStatus.REVERSED },
      },
      tx,
    );
  }

  /**
   * The new stock cycle starts at the original cost basis: these rows open it, so the next sale does not
   * count the rows booked before them. The purchase price stays a PURCHASE row of
   * its own, because only it lowers the margin VAT (AUT-3568); the costs follow as an ADJUSTMENT.
   */
  private async carryBackIntoStock(
    tx: Prisma.TransactionClient,
    sale: Awaited<ReturnType<VehicleSaleReversalService['loadSale']>>,
    price: {
      purchasePrice: Prisma.Decimal | null;
      corrected: Prisma.Decimal;
    },
    takenBackAt: Date,
  ): Promise<void> {
    const { purchasePrice, corrected } = price;
    // The ledger holds gross amounts: add back the input VAT the sale deducted from its cost basis.
    const basis = (sale.cost_basis_snapshot ?? new Prisma.Decimal(0))
      .add(sale.input_vat_snapshot ?? 0)
      .add(corrected);
    const row = {
      vehicleId: sale.vehicle_id,
      vehicleSaleId: sale.id,
      postingDate: takenBackAt,
    };
    if (purchasePrice !== null) {
      await this.ledger.append(
        {
          ...row,
          entryType: VehicleLedgerEntryType.PURCHASE,
          amount: purchasePrice,
          notes: 'Purchase price carried back into stock (AUT-2946)',
        },
        tx,
      );
    }
    const costs = basis.sub(purchasePrice ?? 0);
    if (!costs.isZero()) {
      await this.ledger.append(
        {
          ...row,
          entryType: VehicleLedgerEntryType.ADJUSTMENT,
          amount: costs,
          notes: 'Cost basis carried back into stock (AUT-2946)',
        },
        tx,
      );
    }
  }

  private loadSale(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
    tenantId: string,
    siteIds: string[],
  ) {
    return db.vehicleSale
      .findFirst({
        where: {
          id,
          tenant_id: tenantId,
          site_id: { in: siteIds },
          vehicle: { is: { tenant_id: tenantId } },
        },
        include: {
          vehicle: true,
          financing: true,
          invoice: {
            include: {
              credit_notes: {
                where: {
                  tenant_id: tenantId,
                  status: CreditNoteStatus.FINALIZED,
                },
                select: { total_net: true, total_gross: true },
              },
            },
          },
        },
      })
      .then((sale) => {
        if (!sale) {
          throw new NotFoundException({
            code: 'VEHICLE_SALE_NOT_FOUND',
            message: `Vehicle sale ${id} not found`,
          });
        }
        return sale;
      });
  }

  private async evaluate(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
    tenantId: string,
    siteIds: string[],
  ): Promise<VehicleSaleReversalStatus> {
    const sale = await this.loadSale(db, id, tenantId, siteIds);
    const otherInvoicedSales = await db.vehicleSale.count({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle_id: sale.vehicle_id,
        status: VehicleSaleStatus.INVOICED,
        id: { not: sale.id },
      },
    });
    // A margin credit note stores the gross amount as its net (AUT-2947), so margin invoices compare gross.
    const amount =
      sale.invoice?.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
        ? 'total_gross'
        : 'total_net';
    const blockedCode = findReversalBlock({
      status: sale.status,
      customer_id: privatePartyId(sale),
      inventory_role_snapshot: sale.inventory_role_snapshot,
      cost_basis_snapshot: sale.cost_basis_snapshot,
      invoiceTotalNet: sale.invoice?.[amount] ?? null,
      finalizedCreditsNet:
        sale.invoice?.credit_notes.map((c) => c[amount]) ?? [],
      vehicle: sale.vehicle,
      otherInvoicedSales,
    });
    return {
      saleId: sale.id,
      saleNumber: sale.sale_number,
      vehicleId: sale.vehicle_id,
      status: sale.status,
      eligible: blockedCode === null,
      blockedCode,
      tradeIn: await this.tradeInReturn.describe(db, sale, tenantId, siteIds),
    };
  }
}

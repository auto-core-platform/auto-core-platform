import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleSaleStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  type VehiclePurchase,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import {
  hasMissingLoanPapers,
  loadTradeInLoanSplit,
} from './loan/vehicle-loan.queries.js';
import { creditAfterLoan } from './loan/vehicle-loan.split.js';
import { toSplitDto } from './loan/vehicle-loan.mapper.js';
import { netAmountDue } from './vehicle-trade-in.js';
import { saleReservationDeposit } from './vehicle-reservation.js';
import { findHeldDeposit } from './vehicle-deposit.js';
import { resolveGarantieFacts } from './kaufvertrag/kaufvertrag-garantie.js';
import { omitKaufvertragArchiveInternals } from './kaufvertrag/kaufvertrag-sale-response.js';
import {
  contractFieldData,
  warrantyExclusionData,
} from './vehicle-sale.contract-fields.js';
import type { CreateVehicleSaleDto } from './dto/create-vehicle-sale.dto.js';
import { assertVehicleIsSellable } from './vehicle-sale.guards.js';
import {
  buildCreateWarrantyFacts,
  computeSaleWarrantySnapshot,
  saleWarrantySeller,
  toGewaehrleistungReadFields,
} from './vehicle-sale.warranty.js';
import { viennaIsoDay } from './gewaehrleistung/gewaehrleistung-status.js';
import { loadSiteVatRate } from './vehicle-sale-vat.js';
import {
  isActualValueCountry,
  tradeInExcess,
} from './trade-in-actual-value.js';
import { isStandardSale, loadSalePurchaseTax } from './vehicle-sale-tax.js';
import { taxPurchasePrice } from './vehicle-cost.js';
import { loadFinancingView } from './financing/vehicle-sale-financing.view.js';
import { buildSalePreview, type PreviewSale } from './vehicle-sale-preview.js';
import { writeVehicleLine } from './lines/vehicle-sale-line.store.js';
import { assertNoOpenDraft } from './vehicle-sale-open-drafts.js';
import { lockVehicleForPartyWrite } from '../vehicle/vehicle-party.writer.js';
import { toSaleLineResponses } from './lines/vehicle-sale-line.response.js';
import { buildSaleLineInvoice } from './lines/vehicle-sale-line.invoice.js';
import { extraLines, type SaleLine } from './lines/vehicle-sale-line.rules.js';
import {
  INTERNAL_ORDER_LINK_INCLUDE,
  openStockPrepWhere,
} from './lines/vehicle-sale-internal-order.js';

/** Net and VAT of a sale with further positions; null for the car alone or without a rate. */
function previewLineTotals(
  lines: readonly SaleLine[],
  vatRate: Prisma.Decimal | null,
) {
  if (!vatRate || extraLines(lines).length === 0) return null;
  const { totals, nonRevenueTotal } = buildSaleLineInvoice({
    lines,
    vehicleDescription: '',
    taxRate: vatRate,
    groups: {},
  });
  // Net of the taxed supply: money paid for the customer and NoVA are no proceeds (AUT-4550, AUT-4555).
  return {
    totalNet: totals.totalNet.sub(nonRevenueTotal),
    totalTax: totals.totalTax,
  };
}

/**
 * Creates and reads vehicle sales and decides whether a vehicle can be sold at all.
 * Draft updates and corrections live in VehicleSaleTransitionService, finalizing in
 * VehicleSaleFinalizeService; both call back here for the sellability check.
 */
@Injectable()
export class VehicleSaleService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly ledger: VehicleLedgerService;

  // Fields are assigned in the body rather than declared as parameter properties: cohesion analysis
  // otherwise counts the constructor as a separate component and flags the whole class as low-cohesion.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    ledger: VehicleLedgerService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.ledger = ledger;
  }

  async create(dto: CreateVehicleSaleDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const buyer = await this.assertSellable(
      tenantId,
      dto.vehicle_id,
      dto.customer_id,
    );

    // Verify vehicle's lot belongs to the active site
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: dto.vehicle_id, tenant_id: tenantId },
      include: {
        location: { include: { site: { include: { legal_entity: true } } } },
      },
    });
    if (!vehicle?.location || vehicle.location.site_id !== siteId) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_VEHICLE_OTHER_SITE',
        message:
          'Vehicle is parked at a lot that does not belong to the active site',
      });
    }

    const warrantyFacts = buildCreateWarrantyFacts(dto, buyer.type);
    const warrantySnapshot = computeSaleWarrantySnapshot(
      warrantyFacts,
      vehicle.first_registration_date,
      saleWarrantySeller({ site: vehicle.location.site, vehicle }),
    );
    const garantie = resolveGarantieFacts({
      months: dto.garantie_months ?? null,
      terms: dto.garantie_terms ?? null,
      termsProvided: dto.garantie_terms !== undefined,
    });
    const sellerEmployeeId = await this.resolveSellerEmployeeId(
      tenantId,
      dto.seller_employee_id,
    );
    const saleNumber = await this.nextSaleNumber(tenantId);
    return this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, tenantId, [siteId]);
      if (!dto.allow_additional_draft) {
        // The vehicle row lock makes two sellers saving at once take turns.
        await lockVehicleForPartyWrite(tx, tenantId, dto.vehicle_id);
        await assertNoOpenDraft(tx, tenantId, siteId, dto.vehicle_id);
      }

      const created = await tx.vehicleSale.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          sale_number: saleNumber,
          vehicle_id: dto.vehicle_id,
          customer_id: dto.customer_id,
          seller_employee_id: sellerEmployeeId,
          sale_price: new Prisma.Decimal(dto.sale_price),
          total_gross: new Prisma.Decimal(dto.sale_price),
          ...garantie,
          ...contractFieldData(dto),
          ...warrantyExclusionData({
            requested: dto.warranty_excluded,
            stored: false,
            buyerType: buyer.type,
            buyerIsConsumer: warrantyFacts.buyer_is_consumer,
          }),
          ...warrantyFacts,
          ...warrantySnapshot,
        },
      });
      await writeVehicleLine(
        tx,
        { tenantId, saleId: created.id, siteId },
        created.sale_price,
      );
      return {
        ...omitKaufvertragArchiveInternals(created),
        ...toGewaehrleistungReadFields(created, viennaIsoDay(new Date())),
      };
    });
  }

  /** Explicit seller (validated), explicit null, or the employee linked to the signed-in user. */
  private async resolveSellerEmployeeId(
    tenantId: string,
    requested: string | null | undefined,
  ): Promise<string | null> {
    if (requested === null) return null;
    if (requested !== undefined) {
      await this.assertSellerEmployee(tenantId, requested);
      return requested;
    }
    const userId = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!userId) return null;
    const own = await this.prisma.employee.findFirst({
      where: { tenant_id: tenantId, user_id: userId, is_active: true },
      select: { id: true },
    });
    return own?.id ?? null;
  }

  /** The seller must be an active employee of the tenant. */
  async assertSellerEmployee(tenantId: string, employeeId: string) {
    const active = await this.prisma.employee.count({
      where: { id: employeeId, tenant_id: tenantId, is_active: true },
    });
    if (active === 0) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_SALE_SELLER_INVALID',
        message: 'Seller must be an active employee of this tenant',
      });
    }
  }

  async findOne(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
        vehicle: {
          is: { tenant_id: tenantId, site_id: { in: authorizedSiteIds } },
        },
        customer: { is: { tenant_id: tenantId } },
      },
      include: {
        vehicle: true,
        customer: true,
        invoice: true,
        financing: { include: { driver: true } },
        lines: {
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          include: INTERNAL_ORDER_LINK_INCLUDE,
        },
      },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    const tradeIn = await this.findTradeInPurchase(
      sale.trade_in_purchase_id,
      tenantId,
      authorizedSiteIds,
    );
    const entries = await this.ledger.listForVehicle(sale.vehicle_id);
    const tradeInLoan = await loadTradeInLoanSplit(
      this.prisma,
      tenantId,
      tradeIn,
    );
    // AUT-4601: with a loan only the seller's part of the trade-in comes off; null while unknown.
    const tradeInCredit = tradeIn
      ? creditAfterLoan(tradeIn.purchase_price, tradeInLoan)
      : new Prisma.Decimal(0);
    const financing = await this.financingView(sale, tenantId, tradeInCredit);
    const actualValueApplies = await this.tradeInActualValueApplies(
      sale,
      tenantId,
    );
    const figures = await this.previewFigures(
      sale,
      tenantId,
      entries,
      tradeInExcess(actualValueApplies ? tradeIn : null),
    );
    // AUT-4550: what the buyer pays, money paid for them included.
    const amountToPay = sale.total_gross ?? sale.sale_price;
    return {
      ...omitKaufvertragArchiveInternals(sale),
      ...toGewaehrleistungReadFields(sale, viennaIsoDay(new Date())),
      invoice: sale.invoice ? omitInvoiceSnapshot(sale.invoice) : sale.invoice,
      vehicle: stripVehicleIdentityResolutionState(sale.vehicle),
      trade_in_purchase: tradeIn,
      ...figures,
      trade_in_actual_value_applies: actualValueApplies,
      financing,
      lines: toSaleLineResponses(sale),
      open_internal_order: await this.findOpenInternalOrder(sale, tenantId),
      total_gross: amountToPay,
      reservation_deposit: saleReservationDeposit(sale),
      reservation_deposit_held: await this.isDepositHeld(sale, tenantId),
      amount_due_preview:
        tradeInCredit && netAmountDue(amountToPay, tradeInCredit),
      trade_in_loan: toSplitDto(tradeInLoan),
      loan_papers_missing: await hasMissingLoanPapers(
        this.prisma,
        tenantId,
        sale.vehicle_id,
      ),
    };
  }

  /** AUT-4689: false once a down payment invoice took the draft's deposit over: cancelling then asks only there. */
  private async isDepositHeld(
    sale: Parameters<typeof saleReservationDeposit>[0] & {
      vehicle_id: string;
    },
    tenantId: string,
  ) {
    if (sale.status !== VehicleSaleStatus.DRAFT) return false;
    if (!saleReservationDeposit(sale)) return false;
    return !!(await findHeldDeposit(this.prisma, tenantId, sale.vehicle_id));
  }

  /** AUT-4600: before the invoice, the trade-in and the deposit settle the customer's part. */
  private financingView(
    sale: Parameters<typeof loadFinancingView>[2] &
      Parameters<typeof saleReservationDeposit>[0] & {
        total_gross: Prisma.Decimal | null;
        sale_price: Prisma.Decimal;
      },
    tenantId: string,
    tradeInCredit: Prisma.Decimal | null,
  ) {
    return loadFinancingView(this.prisma, tenantId, sale, {
      total: sale.total_gross ?? sale.sale_price,
      settled:
        tradeInCredit && tradeInCredit.plus(saleReservationDeposit(sale) ?? 0),
    });
  }

  /** The internal order a draft's car is in preparation for: it blocks the invoice. */
  private async findOpenInternalOrder(
    sale: {
      status: VehicleSaleStatus;
      site_id: string | null;
      vehicle_id: string;
    },
    tenantId: string,
  ) {
    if (sale.status !== VehicleSaleStatus.DRAFT || !sale.site_id) return null;
    return this.prisma.workshopOrder.findFirst({
      where: openStockPrepWhere({
        tenantId,
        siteId: sale.site_id,
        vehicleId: sale.vehicle_id,
      }),
      select: { id: true, order_number: true },
    });
  }

  /** AUT-4240: only an AT margin draft asks for the actual value of the trade-in. */
  private async tradeInActualValueApplies(
    sale: PreviewSale,
    tenantId: string,
  ): Promise<boolean> {
    if (
      sale.status !== VehicleSaleStatus.DRAFT ||
      !sale.site_id ||
      isStandardSale(sale.vehicle, sale.margin_waived)
    ) {
      return false;
    }
    return isActualValueCountry(this.prisma, tenantId, sale.site_id);
  }

  /** Figures of the sale page with the tax case of the vehicle's current purchase (AUT-3579). */
  private async previewFigures(
    sale: PreviewSale & { lines: SaleLine[] },
    tenantId: string,
    entries: Awaited<ReturnType<VehicleLedgerService['listForVehicle']>>,
    excess: Prisma.Decimal,
  ) {
    const draft = sale.status === VehicleSaleStatus.DRAFT;
    const purchase =
      sale.site_id && draft
        ? await loadSalePurchaseTax(
            this.prisma,
            tenantId,
            sale.vehicle_id,
            sale.site_id,
          )
        : null;
    // The rate is only needed where a VAT figure can be shown.
    const vatRate =
      sale.site_id &&
      draft &&
      (isStandardSale(sale.vehicle, sale.margin_waived) ||
        taxPurchasePrice(entries) !== null)
        ? await loadSiteVatRate(this.prisma, tenantId, sale.site_id)
        : null;
    return buildSalePreview({
      sale,
      entries,
      purchase,
      vatRate,
      tradeInExcess: excess,
      // A rate is only loaded for a draft, the only state with a computed total.
      lineTotals: previewLineTotals(sale.lines, vatRate),
    });
  }

  async hasOpenStockPrep(
    vehicleId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const db = tx ?? this.prisma;
    const open = await db.workshopOrder.count({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
        status: {
          notIn: [
            WorkshopOrderStatus.COMPLETED,
            WorkshopOrderStatus.INVOICED,
            WorkshopOrderStatus.CANCELLED,
          ],
        },
      },
    });
    return open > 0;
  }

  /** Trade-in purchase of a sale, read through the authorized sites: never a tenant-only include. */
  async findTradeInPurchase(
    tradeInPurchaseId: string | null,
    tenantId: string,
    authorizedSiteIds: string[],
  ): Promise<VehiclePurchase | null> {
    if (!tradeInPurchaseId) {
      return null;
    }
    return this.prisma.vehiclePurchase.findFirst({
      where: {
        id: tradeInPurchaseId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
    });
  }

  async assertSellable(
    tenantId: string,
    vehicleId: string,
    buyerId: string,
    tx?: Prisma.TransactionClient,
    /**
     * Saving a draft also works while the car is in preparation; the invoice does not. AUT-4600: a reservation
     * for the driver of a leasing sale counts for the company.
     */
    options: { allowPreparation?: boolean; driverId?: string | null } = {},
  ) {
    const db = tx ?? this.prisma;
    const vehicle = await db.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      include: {
        reserved_for_customer: {
          select: { first_name: true, last_name: true, company_name: true },
        },
      },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    assertVehicleIsSellable(vehicle, buyerId, options);
    if (
      !options.allowPreparation &&
      (await this.hasOpenStockPrep(vehicleId, tx))
    ) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STOCK_PREP_OPEN',
        message: 'Vehicle has an open stock-prep workshop order',
      });
    }
    const buyer = await db.customer.findFirst({
      where: { id: buyerId, tenant_id: tenantId },
    });
    if (!buyer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer ${buyerId} not found`,
      });
    }
    return buyer;
  }

  private async nextSaleNumber(tenantId: string) {
    const year = new Date().getFullYear();
    const prefix = `VS-${year}-`;
    const settings = await this.prisma.$transaction(async (tx) => {
      await tx.financeSettings.upsert({
        where: { tenant_id: tenantId },
        update: {},
        create: {
          tenant_id: tenantId,
          workshop_order_prefix: 'WO-{YYYY}-',
          vehicle_sale_prefix: 'VS-{YYYY}-',
        },
      });
      return tx.financeSettings.update({
        where: { tenant_id: tenantId },
        data: { next_vehicle_sale_number: { increment: 1 } },
        select: { next_vehicle_sale_number: true },
      });
    });
    return `${prefix}${String(settings.next_vehicle_sale_number - 1).padStart(4, '0')}`;
  }
}

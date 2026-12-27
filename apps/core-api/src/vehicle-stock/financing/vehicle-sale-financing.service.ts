import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CustomerType,
  Prisma,
  VehicleSaleFinancingKind,
  VehicleSaleStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { AuditService } from '../../audit/audit.service.js';
import { partyWriteContext } from '../../vehicle/vehicle-party.writer.js';
import { dayToDate } from '../../vehicle/vehicle-party-date.util.js';
import { SALE_STATE_CHANGED_MESSAGE } from '../vehicle-sale.guards.js';
import {
  buildDraftWarrantyFacts,
  computeSaleWarrantySnapshot,
  saleWarrantySeller,
} from '../vehicle-sale.warranty.js';
import { findAuditActorId } from '../vehicle-sale.audit.js';
import { VehicleSaleService } from '../vehicle-sale.service.js';
import type { UpsertVehicleSaleFinancingDto } from '../dto/vehicle-sale-financing.dto.js';
import { privatePartyId } from './vehicle-sale-financing.rules.js';
import { writeLeasingPartiesInTx } from './vehicle-sale-financing.parties.js';
import {
  financingAmountTooHigh,
  financingBankRequired,
  financingClosed,
  financingDriverRequired,
  financingInvoiceIssued,
  financingTradeInSeller,
} from './vehicle-sale-financing.errors.js';

type FinancedSale = Prisma.VehicleSaleGetPayload<{
  include: {
    financing: true;
    vehicle: true;
    site: { select: { legal_entity: { select: { country_iso: true } } } };
  };
}>;

/** Who buys and who drives after a change; the driver is null for a loan. */
type Parties = { buyerId: string; driverId: string | null };

function optionalDay(day: string | null | undefined): Date | null {
  return dayToDate(day ?? null);
}

/** The columns of the financing row. A leasing company is the buyer, so it has no bank name or amount. */
function financingColumns(
  dto: UpsertVehicleSaleFinancingDto,
  driverId: string | null,
) {
  const loan = dto.kind === VehicleSaleFinancingKind.LOAN;
  return {
    kind: dto.kind,
    state: dto.state,
    bank_name: loan ? (dto.bank_name ?? null) : null,
    financed_amount: loan
      ? new Prisma.Decimal(dto.financed_amount as number)
      : null,
    driver_customer_id: driverId,
    contract_number: dto.contract_number ?? null,
    approval_valid_until: optionalDay(dto.approval_valid_until),
    contract_ends_on: optionalDay(dto.contract_ends_on),
    planned_handover_on: optionalDay(dto.planned_handover_on),
  };
}

function assertLoanFacts(
  sale: FinancedSale,
  dto: UpsertVehicleSaleFinancingDto,
): void {
  if (dto.kind !== VehicleSaleFinancingKind.LOAN) return;
  if (!dto.bank_name || !dto.financed_amount) throw financingBankRequired();
  if (
    new Prisma.Decimal(dto.financed_amount).gt(
      sale.total_gross ?? sale.sale_price,
    )
  ) {
    throw financingAmountTooHigh();
  }
}

/** Leasing: company and driver. The buyer so far becomes the driver unless one is named. */
function resolveParties(
  sale: FinancedSale,
  dto: UpsertVehicleSaleFinancingDto,
): Parties {
  const driverSoFar = privatePartyId(sale);
  if (dto.kind !== VehicleSaleFinancingKind.LEASING) {
    return { buyerId: driverSoFar, driverId: null };
  }
  const leasingSoFar = sale.financing?.driver_customer_id
    ? sale.customer_id
    : undefined;
  const buyerId = dto.leasing_company_id ?? leasingSoFar;
  const driverId = dto.driver_customer_id ?? driverSoFar;
  if (!buyerId || buyerId === driverId) throw financingDriverRequired();
  return { buyerId, driverId };
}

/** After the invoice neither the kind nor who is billed or drives can change. */
function assertInvoicedChange(
  sale: FinancedSale,
  next: Parties,
  kind: VehicleSaleFinancingKind | null,
): void {
  const leasing = sale.financing?.kind === VehicleSaleFinancingKind.LEASING;
  const becomesLeasing = kind === VehicleSaleFinancingKind.LEASING;
  if (
    leasing !== becomesLeasing ||
    next.buyerId !== sale.customer_id ||
    next.driverId !== (sale.financing?.driver_customer_id ?? null)
  ) {
    throw financingInvoiceIssued();
  }
}

function auditFacts(
  customerId: string,
  financing: { state: string; kind: string } | null,
) {
  return {
    customer_id: customerId,
    financing: financing?.state ?? null,
    kind: financing?.kind ?? null,
  };
}

/**
 * Sets and removes who finances a sale (AUT-4600). On a draft the buyer of a leasing sale is the leasing company;
 * after the invoice only the bank's facts and the state can change.
 */
@Injectable()
export class VehicleSaleFinancingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly sales: VehicleSaleService,
    private readonly auditService: AuditService,
    private readonly requestContext: RequestContextService,
  ) {}

  async upsert(id: string, dto: UpsertVehicleSaleFinancingDto) {
    const { tenantId, sale } = await this.findOpenSale(id);
    assertLoanFacts(sale, dto);
    const next = resolveParties(sale, dto);
    await this.write(tenantId, sale, next, dto);
    return this.sales.findOne(id);
  }

  /** The customer pays everything: the financing goes, and a leasing sale is billed to the driver again. */
  async remove(id: string) {
    const { tenantId, sale } = await this.findOpenSale(id);
    if (sale.financing) {
      const next = { buyerId: privatePartyId(sale), driverId: null };
      await this.write(tenantId, sale, next, null);
    }
    return this.sales.findOne(id);
  }

  private async findOpenSale(id: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle: { is: { tenant_id: tenantId, site_id: { in: siteIds } } },
      },
      include: {
        financing: true,
        vehicle: true,
        site: { select: { legal_entity: { select: { country_iso: true } } } },
      },
    });
    if (!sale) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${id} not found`,
      });
    }
    if (
      sale.status !== VehicleSaleStatus.DRAFT &&
      sale.status !== VehicleSaleStatus.INVOICED
    ) {
      throw financingClosed();
    }
    return { tenantId, sale };
  }

  private async write(
    tenantId: string,
    sale: FinancedSale,
    next: Parties,
    dto: UpsertVehicleSaleFinancingDto | null,
  ): Promise<void> {
    const invoiced = sale.status === VehicleSaleStatus.INVOICED;
    if (invoiced) assertInvoicedChange(sale, next, dto?.kind ?? null);
    await this.prisma.$transaction(async (tx) => {
      if (sale.site_id) {
        await lockSitesAndAssertActive(tx, tenantId, [sale.site_id]);
      }
      // The sale row first, as at finalize: an invoice cannot slip in between.
      await this.touchSale(
        tx,
        tenantId,
        sale,
        // After the invoice buyer and driver are fixed, and the car is no longer stock to be checked.
        invoiced ? {} : await this.draftBuyerData(tx, tenantId, sale, next),
      );
      if (dto) {
        await this.saveRow(tx, tenantId, sale.id, dto, next.driverId);
      } else {
        await tx.vehicleSaleFinancing.deleteMany({
          where: { tenant_id: tenantId, vehicle_sale_id: sale.id },
        });
      }
      if (invoiced && next.driverId) {
        await this.refreshParties(tx, tenantId, sale, next, dto);
      }
      await this.recordAudit(tx, tenantId, sale, next, dto);
    });
  }

  /** The new buyer of a draft, with the warranty facts that follow from it; empty when the buyer stays. */
  private async draftBuyerData(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sale: FinancedSale,
    next: Parties,
  ): Promise<Prisma.VehicleSaleUncheckedUpdateManyInput> {
    const driverChanged =
      next.driverId !== (sale.financing?.driver_customer_id ?? null);
    if (next.buyerId === sale.customer_id && !driverChanged) return {};
    const privateId = next.driverId ?? next.buyerId;
    if (sale.trade_in_purchase_id) {
      await this.assertTradeInSeller(tx, tenantId, sale, privateId);
    }
    const buyer = await this.sales.assertSellable(
      tenantId,
      sale.vehicle_id,
      next.buyerId,
      tx,
      // Only the draft is saved here; the invoice checks the preparation itself.
      { allowPreparation: true, driverId: next.driverId },
    );
    if (next.driverId) {
      await this.assertCustomer(tx, tenantId, next.driverId);
    }
    if (next.buyerId === sale.customer_id) return {};
    const consumer = buyer.type === CustomerType.PRIVATE;
    const facts = buildDraftWarrantyFacts(sale, {
      buyer_is_consumer: consumer,
      ...(consumer ? {} : { gewaehrleistung_shortened_negotiated: false }),
    });
    return {
      customer_id: next.buyerId,
      ...facts,
      ...computeSaleWarrantySnapshot(
        facts,
        sale.vehicle.first_registration_date,
        saleWarrantySeller(sale),
      ),
    };
  }

  private async assertTradeInSeller(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sale: FinancedSale,
    privateId: string,
  ): Promise<void> {
    const match = await tx.vehiclePurchase.count({
      where: {
        id: sale.trade_in_purchase_id as string,
        tenant_id: tenantId,
        site_id: sale.site_id as string,
        customer_id: privateId,
      },
    });
    if (match === 0) throw financingTradeInSeller();
  }

  private async assertCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customerId: string,
  ): Promise<void> {
    const found = await tx.customer.count({
      where: { id: customerId, tenant_id: tenantId },
    });
    if (found === 0) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer ${customerId} not found`,
      });
    }
  }

  private async touchSale(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sale: FinancedSale,
    data: Prisma.VehicleSaleUncheckedUpdateManyInput,
  ): Promise<void> {
    const touched = await tx.vehicleSale.updateMany({
      where: {
        id: sale.id,
        tenant_id: tenantId,
        status: sale.status,
        customer_id: sale.customer_id,
      },
      data: { ...data, updatedAt: new Date() },
    });
    if (touched.count !== 1) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_STATE_CHANGED',
        message: SALE_STATE_CHANGED_MESSAGE,
      });
    }
  }

  private async saveRow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    saleId: string,
    dto: UpsertVehicleSaleFinancingDto,
    driverId: string | null,
  ): Promise<void> {
    const data = financingColumns(dto, driverId);
    await tx.vehicleSaleFinancing.upsert({
      where: {
        tenant_id_vehicle_sale_id: {
          tenant_id: tenantId,
          vehicle_sale_id: saleId,
        },
      },
      create: { tenant_id: tenantId, vehicle_sale_id: saleId, ...data },
      update: data,
    });
  }

  /** A changed contract number or end of an invoiced leasing sale reaches the vehicle. */
  private async refreshParties(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sale: FinancedSale,
    next: Parties,
    dto: UpsertVehicleSaleFinancingDto | null,
  ): Promise<void> {
    const contract = dto?.contract_number ?? null;
    const endsOn = optionalDay(dto?.contract_ends_on);
    const unchanged =
      contract === sale.financing?.contract_number &&
      endsOn?.getTime() === sale.financing?.contract_ends_on?.getTime();
    if (unchanged) return;
    const ctx = partyWriteContext(tenantId);
    await writeLeasingPartiesInTx(tx, ctx, sale.vehicle_id, {
      companyId: next.buyerId,
      driverId: next.driverId as string,
      contractNumber: contract,
      contractEndsOn: endsOn,
    });
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sale: FinancedSale,
    next: Parties,
    dto: UpsertVehicleSaleFinancingDto | null,
  ): Promise<void> {
    const before = auditFacts(sale.customer_id, sale.financing);
    const after = auditFacts(next.buyerId, dto);
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: sale.id,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before,
        after,
        diff: after,
      },
      tx,
    );
  }
}

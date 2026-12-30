import { loadDefaultRevenueGroups } from '../finance/default-revenue-groups.helpers.js';
import { freezeKaufvertragSigningFacts } from './kaufvertrag/kaufvertrag-contract.loader.js';
import { ConflictException, Injectable } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleInventoryRole,
  VehicleLedgerEntryType,
  VehicleRecordSource,
  VehicleSaleStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertPersistedSiteId } from '../site/document-retarget.helpers.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { VehicleLedgerService } from './vehicle-ledger.service.js';
import { saleReservationDeposit } from './vehicle-reservation.js';
import { netAmountDue, tradeInOffset } from './vehicle-trade-in.js';
import { loadSaleDocumentLanguage } from './vehicle-sale-invoice-texts.js';
import { settleWithTradeIn } from './vehicle-sale-trade-in-settlement.js';
import { loadTradeInCredit } from './loan/vehicle-loan.queries.js';
import {
  depositPaidLine,
  loadSaleDeposit,
  settleSalePartPayments,
} from './vehicle-sale-deposit-settlement.js';
import { daysInStock } from './vehicle-stock-reports.math.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import {
  SALE_STATE_CHANGED_MESSAGE,
  SELLABLE_STATUSES,
  assertBuyerNotBlockedForInvoicing,
} from './vehicle-sale.guards.js';
import { assertVehicleNotOnLoan } from './vehicle-sale.loaner.js';
import { lockVehicleForPartyWrite } from '../vehicle/vehicle-party.writer.js';
import {
  computeSaleWarrantySnapshot,
  finalizeWarrantyInput,
  saleWarrantySeller,
} from './vehicle-sale.warranty.js';
import { findReceivedStockPurchaseIdForActiveSite } from '../vehicle/equipment/vehicle-equipment-stock-cycle.js';
import { deactivateVehicleListingsOnSale } from '../vehicle/listing/vehicle-listing-sale-deactivate.js';
import { Autoscout24DmsListingPushService } from '../vehicle/listing-export/autoscout24-dms/autoscout24-dms-listing-push.service.js';
import {
  assignInvoiceNumber,
  buildFinalizeFigures,
  buildFinalizeResponse,
  buildVehicleSaleInvoiceData,
  findFinalizeLedgerEntries,
  findLockedDraftForFinalize,
  findSaleForFinalize,
  loadFinalizableTradeIn,
  type FinalizeSale,
} from './vehicle-sale.finalize.js';
import {
  applyDownPayments,
  DOWN_PAYMENT_MISMATCH,
  withDownPayments,
  DOWN_PAYMENT_EXCEEDS_TOTAL,
  type AppliedDownPayments,
} from '../invoices/down-payment-settlement.js';
import {
  type EInvoicePreflight,
  openEInvoiceCommit,
} from '../e-invoice/e-invoice-commit.js';
import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { vehicleSaleCandidate } from './vehicle-sale.e-invoice.js';
import { amountToPay } from './lines/vehicle-sale-line.rules.js';
import { assertNovaIssuable } from './lines/vehicle-sale-nova.rules.js';
import { recordSaleNova } from './lines/vehicle-sale-nova.entries.js';
import { loadSiteVatRate } from './vehicle-sale-vat.js';
import {
  assertTaxConfirmed,
  isStandardSale,
  loadSalePurchaseTax,
} from './vehicle-sale-tax.js';
import { findAuditActorId } from './vehicle-sale.audit.js';
import { closeOtherDrafts } from './vehicle-sale-close-others.js';
import { claimTradeInExcess } from './trade-in-actual-value.js';
import { findSaleLines } from './lines/vehicle-sale-line.store.js';
import { assertNoExtraLines } from './lines/vehicle-sale-line.guards.js';
import { VehicleSaleService } from './vehicle-sale.service.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';
import { writeSaleLeasingParties } from './financing/vehicle-sale-financing.parties.js';
import { assertDraftAsConfirmed } from './vehicle-sale.confirmed.js';
import type { ConfirmedVehicleSaleDto } from './dto/finalize-vehicle-sale.dto.js';

type LockedSale = {
  sale: FinalizeSale;
  persistedSiteId: string;
  commitmentContext: Awaited<
    ReturnType<InvoiceSnapshotCommitService['lockCommitmentContext']>
  >;
  invoiceDate: Date;
  figures: ReturnType<typeof buildFinalizeFigures>;
  lines: Awaited<ReturnType<typeof findSaleLines>>;
  /** Read before the row lock, whose no-op write bumps the sale's version. */
  draftUpdatedAt: Date;
};

/** What is left after the down payments; a trade-in worth more than that is not netted. */
function saleAmountDue(
  amountDue: Prisma.Decimal,
  invoice: { total_gross: Prisma.Decimal },
  billed: { total_gross: Prisma.Decimal },
): Prisma.Decimal {
  const rest = amountDue.sub(invoice.total_gross.sub(billed.total_gross));
  if (rest.lt(0)) {
    throw new ConflictException({
      code: DOWN_PAYMENT_EXCEEDS_TOTAL,
      message:
        'Down payments and trade-in are higher than the price. Cancel a down payment first.',
    });
  }
  return rest;
}

/** The margin VAT the down payments carried is not declared a second time. */
export function remainingMargin<T extends { margin_tax: string } | undefined>(
  margin: T,
  downPayments: AppliedDownPayments | null,
) {
  if (margin && downPayments?.marginTax.gt(margin.margin_tax)) {
    throw new ConflictException({
      code: DOWN_PAYMENT_MISMATCH,
      message:
        'The down payments already carry more VAT than the sale. Cancel them first.',
    });
  }
  return margin && downPayments
    ? {
        ...margin,
        margin_tax: new Prisma.Decimal(margin.margin_tax)
          .sub(downPayments.marginTax)
          .toFixed(2),
      }
    : margin;
}

/** Completes a draft sale: writes the invoice, retires the vehicle from stock and posts the SALE ledger row. */
@Injectable()
export class VehicleSaleFinalizeService {
  private readonly prisma: PrismaService;
  private readonly tenantContext: TenantContextService;
  private readonly siteContext: SiteContextService;
  private readonly sales: VehicleSaleService;
  private readonly ledger: VehicleLedgerService;
  private readonly snapshotCommit: InvoiceSnapshotCommitService;
  private readonly auditService: AuditService;
  private readonly requestContext: RequestContextService;
  private readonly autoscout24DmsPush: Autoscout24DmsListingPushService;
  private readonly eInvoiceIssuance: EInvoiceIssuanceService;

  // Fields are assigned in the body rather than declared as parameter properties: cohesion analysis
  // otherwise counts the constructor as a separate component and flags the whole class as low-cohesion.
  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    siteContext: SiteContextService,
    sales: VehicleSaleService,
    ledger: VehicleLedgerService,
    snapshotCommit: InvoiceSnapshotCommitService,
    auditService: AuditService,
    requestContext: RequestContextService,
    autoscout24DmsPush: Autoscout24DmsListingPushService,
    eInvoiceIssuance: EInvoiceIssuanceService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.siteContext = siteContext;
    this.sales = sales;
    this.ledger = ledger;
    this.snapshotCommit = snapshotCommit;
    this.auditService = auditService;
    this.requestContext = requestContext;
    this.autoscout24DmsPush = autoscout24DmsPush;
    this.eInvoiceIssuance = eInvoiceIssuance;
  }

  async finalize(
    id: string,
    confirmed?: ConfirmedVehicleSaleDto,
    keepPartyIds?: string[],
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const { response, dmsSaleContext } = await this.eInvoiceIssuance.run(
      vehicleSaleCandidate(this.snapshotCommit, this.siteContext, {
        id,
        tenantId,
        siteId,
      }),
      (preflight) =>
        this.prisma.$transaction((tx) =>
          this.finalizeInTransaction(
            tx,
            id,
            tenantId,
            siteId,
            confirmed,
            preflight,
            keepPartyIds,
          ),
        ),
    );

    if (dmsSaleContext) {
      await this.autoscout24DmsPush
        .deactivateAfterVehicleSale({
          tenantId,
          siteId,
          vehicleId: dmsSaleContext.vehicleId,
          stockPurchaseId: dmsSaleContext.stockPurchaseId,
        })
        .catch(() => undefined);
    }

    return response;
  }

  private async finalizeInTransaction(
    tx: Prisma.TransactionClient,
    id: string,
    tenantId: string,
    siteId: string,
    confirmed: ConfirmedVehicleSaleDto | undefined,
    preflight: EInvoicePreflight | null,
    keepPartyIds?: string[],
  ) {
    const locked = await this.lockAndMarkInvoiced(
      tx,
      id,
      tenantId,
      siteId,
      confirmed,
    );
    const written = await this.writeSaleInvoice(
      tx,
      id,
      tenantId,
      siteId,
      locked,
      preflight,
    );
    await this.storeSigningFacts(tx, tenantId, locked);
    const dmsSaleContext = await this.closeOutVehicle(
      tx,
      tenantId,
      locked,
      written.posted,
      keepPartyIds,
    );
    return {
      response: buildFinalizeResponse(
        written.posted,
        { ...written.invoice, invoice_number: written.invoiceNumber },
        written.prepared.snapshot,
      ),
      dmsSaleContext,
    };
  }

  /** Freezes what the Kaufvertrag prints from records that keep changing after the sale. */
  private async storeSigningFacts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    { sale, persistedSiteId, lines }: LockedSale,
  ): Promise<void> {
    const facts = await freezeKaufvertragSigningFacts(tx, tenantId, {
      ...sale,
      lines,
    });
    await tx.vehicleSale.updateMany({
      where: { id: sale.id, tenant_id: tenantId, site_id: persistedSiteId },
      data: { kaufvertrag_signing_facts: facts },
    });
  }

  /** Locks the site, re-checks the draft and the vehicle, then flips the sale from DRAFT to INVOICED. */
  private async lockAndMarkInvoiced(
    tx: Prisma.TransactionClient,
    id: string,
    tenantId: string,
    siteId: string,
    confirmed: ConfirmedVehicleSaleDto | undefined,
  ): Promise<LockedSale> {
    const draft = await findSaleForFinalize(tx, id, tenantId, siteId);
    const persistedSiteId = assertPersistedSiteId(
      draft.site_id,
      'Vehicle sale site ownership is required',
    );
    const invoiceDate = new Date();
    const commitmentContext = await this.snapshotCommit.lockCommitmentContext(
      tx,
      tenantId,
      {
        sales_order_id: null,
        workshop_order_id: null,
        vehicle_sale_id: draft.id,
        site_id: persistedSiteId,
      },
      invoiceDate,
    );

    const sale = await findLockedDraftForFinalize(
      tx,
      id,
      tenantId,
      commitmentContext.ownership.siteId,
    );
    // First check on the locked draft, so a changed sale is reported as that and not as a follow-on refusal.
    await assertDraftAsConfirmed(
      tx,
      { tenantId, siteId: persistedSiteId },
      sale,
      confirmed,
    );
    assertBuyerNotBlockedForInvoicing(sale.customer);
    await this.sales.assertSellable(
      tenantId,
      sale.vehicle_id,
      sale.customer_id,
      tx,
      { driverId: sale.financing?.driver_customer_id },
    );
    await assertVehicleNotOnLoan(tx, tenantId, sale.vehicle_id);

    const warrantySnapshot = computeSaleWarrantySnapshot(
      finalizeWarrantyInput(sale),
      sale.vehicle.first_registration_date,
      saleWarrantySeller(sale),
    );
    // AUT-4660: no cost may be booked on the car between reading its ledger and taking it out of stock.
    await lockVehicleForPartyWrite(tx, tenantId, sale.vehicle_id);
    const entries = await findFinalizeLedgerEntries(
      tx,
      tenantId,
      sale,
      persistedSiteId,
    );
    const purchase = await loadSalePurchaseTax(
      tx,
      tenantId,
      sale.vehicle_id,
      persistedSiteId,
    );
    assertTaxConfirmed(purchase);
    const standard = isStandardSale(sale.vehicle, sale.margin_waived);
    const lines = await findSaleLines(tx, tenantId, sale.id);
    if (!standard) assertNoExtraLines(lines);
    await assertNovaIssuable(
      tx,
      { tenantId, siteId: persistedSiteId, vehicleId: sale.vehicle_id },
      sale,
      lines,
    );
    const figures = buildFinalizeFigures(
      sale,
      entries,
      await loadSiteVatRate(tx, tenantId, commitmentContext.ownership.siteId),
      { standard, basis: purchase?.facts.tax_basis ?? null },
      await claimTradeInExcess(
        tx,
        this.ledger,
        { tenantId, siteId: persistedSiteId, standard },
        sale.trade_in_purchase_id,
      ),
    );

    await guardedStatusUpdate(bindStatusUpdateMany(tx.vehicleSale), {
      id,
      tenantId,
      from: VehicleSaleStatus.DRAFT,
      to: VehicleSaleStatus.INVOICED,
      extraWhere: { site_id: persistedSiteId },
      // The stock write clears the reservation, so the sale keeps what was paid on it (AUT-3575).
      extraData: {
        ...warrantySnapshot,
        reservation_deposit_snapshot: saleReservationDeposit({
          ...sale,
          status: VehicleSaleStatus.DRAFT,
        }),
      },
      conflictMessage: SALE_STATE_CHANGED_MESSAGE,
    });

    return {
      sale,
      persistedSiteId,
      commitmentContext,
      invoiceDate,
      figures,
      lines,
      draftUpdatedAt: draft.updatedAt,
    };
  }

  /** Writes the sale invoice with its snapshot and number; an attached trade-in settles part of it. */
  private async writeSaleInvoice(
    tx: Prisma.TransactionClient,
    id: string,
    tenantId: string,
    siteId: string,
    locked: LockedSale,
    preflight: EInvoicePreflight | null,
  ) {
    const { sale, persistedSiteId, commitmentContext, invoiceDate, figures } =
      locked;
    const dueDate = new Date(invoiceDate);
    dueDate.setDate(dueDate.getDate() + 14);

    // Read after the guarded status update. The site row lock from lockCommitmentContext is held here, and a
    // trade-in save takes the same lock first, so no save can change the link before the invoice is written.
    const tradeIn = await loadFinalizableTradeIn(
      tx,
      tenantId,
      sale,
      persistedSiteId,
    );
    const posted = await findSaleForFinalize(tx, id, tenantId, siteId);
    const deposit = await loadSaleDeposit(tx, tenantId, sale);
    // AUT-4601: only the seller's part of the trade-in value lowers what is still open.
    const credit = await loadTradeInCredit(tx, tenantId, tradeIn);

    const language = await loadSaleDocumentLanguage(
      tx,
      tenantId,
      posted.customer,
    );

    // Money paid for the customer is owed too, although it is no part of the price (AUT-4550).
    const amountDue = netAmountDue(amountToPay(sale), credit);
    const invoice = await tx.invoice.create({
      data: buildVehicleSaleInvoiceData({
        tenantId,
        posted,
        ownership: commitmentContext.ownership,
        invoiceDate,
        dueDate,
        figures,
        language,
        salePrice: sale.sale_price,
        groups: await loadDefaultRevenueGroups(tx, tenantId),
        lines: locked.lines,
      }),
      include: { items: true, customer: true, vehicle: true },
    });

    await this.snapshotCommit.lockInvoiceRow(tx, tenantId, invoice.id);
    const downPayments = await applyDownPayments(tx, tenantId, {
      source: { vehicle_sale_id: sale.id },
      invoice,
      eInvoice: preflight !== null,
    });
    const billed = withDownPayments(invoice, downPayments);
    const stillOwed = saleAmountDue(amountDue, invoice, billed);
    const prepared = await this.snapshotCommit.prepareV2Snapshot({
      tx,
      tenantId,
      invoice: billed,
      margin: remainingMargin(figures.margin, downPayments),
      downPayments: downPayments?.deducted,
      commitmentContext,
      lockInvoiceRow: false,
      inKindOffset:
        tradeIn && credit
          ? tradeInOffset({ ...tradeIn, purchase_price: credit }, language)
          : undefined,
      depositPaid: deposit ? depositPaidLine(deposit) : undefined,
    });
    const eInvoice = await openEInvoiceCommit(tx, {
      gate: {
        tenantId,
        legalEntityId: prepared.ownership.legalEntityId,
        customer: posted.customer,
        supplyDate: prepared.supplyTo,
        taxMode: prepared.snapshot.tax_mode,
      },
      sourceId: sale.id,
      draftUpdatedAt: locked.draftUpdatedAt,
      // The invoice row is new in this transaction, so it has no draft overrides.
      invoice: { ...billed, id: null },
      prepared,
      preflight,
    });
    const invoiceNumber = await assignInvoiceNumber(
      tx,
      tenantId,
      invoice.id,
      persistedSiteId,
    );
    const snapshot = eInvoice.seal(invoiceNumber);
    await this.snapshotCommit.persistV2Snapshot(tx, tenantId, invoice.id, {
      ...prepared,
      snapshot,
    });
    await eInvoice.persist(tx, invoice.id);
    if (tradeIn && credit) {
      await settleWithTradeIn(tx, {
        tenantId,
        invoiceId: invoice.id,
        ownership: commitmentContext.ownership,
        recordedByUserId: await findAuditActorId(
          tx,
          this.tenantContext,
          tenantId,
        ),
        allowance: credit,
      });
    }
    if (tradeIn) {
      await this.recordTradeInNettedAudit(tx, tenantId, posted.id, {
        invoiceId: invoice.id,
        invoiceNumber,
        tradeInPurchaseId: tradeIn.id,
        allowance: tradeIn.purchase_price,
        salePrice: sale.sale_price,
        amountDue: stillOwed,
      });
    }
    const status = await settleSalePartPayments(tx, {
      tenantId,
      invoice,
      ownership: commitmentContext.ownership,
      deposit,
      hasPartPayment: credit !== null || !!downPayments,
      amountDue: stillOwed,
    });

    return {
      posted,
      invoice: { ...billed, status },
      invoiceNumber,
      prepared,
    };
  }

  /**
   * Records the sale figures, takes the listings down and retires the vehicle from stock.
   * Returns the stock cycle the marketplace push must deactivate after the transaction commits.
   */
  private async closeOutVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    locked: LockedSale,
    posted: FinalizeSale,
    keepPartyIds?: string[],
  ): Promise<{ vehicleId: string; stockPurchaseId: string } | null> {
    const { sale, persistedSiteId, invoiceDate, figures } = locked;
    await tx.vehicleSale.update({
      where: { id: posted.id },
      data: {
        cost_basis_snapshot: figures.basis,
        purchase_price_snapshot: figures.purchasePrice,
        inventory_role_snapshot: sale.vehicle.inventory_role,
        margin_vat_snapshot: figures.standard ? null : figures.vat,
        input_vat_snapshot: figures.inputVat,
        days_to_sell_snapshot: daysInStock(
          sale.vehicle.stock_received_at,
          invoiceDate,
        ),
      },
    });

    await deactivateVehicleListingsOnSale(tx, {
      tenantId,
      siteId: persistedSiteId,
      vehicleId: posted.vehicle_id,
    });
    const stockPurchaseId = await findReceivedStockPurchaseIdForActiveSite(
      tx,
      tenantId,
      posted.vehicle_id,
      persistedSiteId,
    );

    await closeOtherDrafts(tx, this.auditService, {
      tenantId,
      siteIds: await this.siteContext.listAuthorizedSiteIds(tx),
      vehicleId: posted.vehicle_id,
      saleId: posted.id,
      saleNumber: posted.sale_number,
      actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
      source: this.requestContext.getSource() ?? 'API',
    });

    await recordSaleNova(tx, {
      tenantId,
      saleId: posted.id,
      vehicleId: posted.vehicle_id,
      userId:
        (await findAuditActorId(tx, this.tenantContext, tenantId)) ?? null,
      lines: locked.lines,
    });

    await this.releaseStockAndPostLedger(tx, tenantId, posted, {
      persistedSiteId,
      read: sale.vehicle,
      keepPartyIds,
    });

    return stockPurchaseId
      ? { vehicleId: posted.vehicle_id, stockPurchaseId }
      : null;
  }

  private async recordTradeInNettedAudit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    saleId: string,
    netted: {
      invoiceId: string;
      invoiceNumber: string;
      tradeInPurchaseId: string;
      allowance: Prisma.Decimal;
      salePrice: Prisma.Decimal;
      amountDue: Prisma.Decimal;
    },
  ) {
    await this.auditService.recordTenantMutation(
      {
        entityType: 'VehicleSale',
        entityId: saleId,
        action: AuditLogAction.UPDATE,
        actorUserId: await findAuditActorId(tx, this.tenantContext, tenantId),
        source: this.requestContext.getSource() ?? 'API',
        before: null,
        after: {
          invoice_id: netted.invoiceId,
          invoice_number: netted.invoiceNumber,
          trade_in_purchase_id: netted.tradeInPurchaseId,
          sale_price: netted.salePrice.toFixed(2),
          trade_in_allowance: netted.allowance.toFixed(2),
          amount_due: netted.amountDue.toFixed(2),
        },
        diff: { status: VehicleSaleStatus.INVOICED },
      },
      tx,
    );
  }

  /** Takes the vehicle out of stock for its buyer and posts the SALE ledger row, guarded by the stock state. */
  private async releaseStockAndPostLedger(
    tx: Prisma.TransactionClient,
    tenantId: string,
    posted: FinalizeSale,
    guard: {
      persistedSiteId: string;
      read: FinalizeSale['vehicle'];
      keepPartyIds?: string[];
    },
  ): Promise<void> {
    const stockGuard = await tx.vehicle.updateMany({
      where: {
        id: posted.vehicle_id,
        tenant_id: tenantId,
        site_id: guard.persistedSiteId,
        inventory_role: guard.read.inventory_role,
        stock_status: { in: SELLABLE_STATUSES },
        first_registration_date: guard.read.first_registration_date,
        // A reservation changed since it was snapshot must not be cleared unrecorded.
        reserved_for_customer_id: guard.read.reserved_for_customer_id,
        reservation_deposit: guard.read.reservation_deposit,
      },
      data: {
        stock_status: null,
        stock_received_at: null,
        stock_cost_basis: null,
        inventory_role: VehicleInventoryRole.CUSTOMER,
        reserved_for_customer_id: null,
        reserved_until: null,
        reservation_note: null,
        reservation_deposit: null,
        reserved_at: null,
        reserved_by_user_id: null,
      },
    });
    if (stockGuard.count === 0) {
      throw new ConflictException({
        code: 'VEHICLE_SALE_VEHICLE_NOT_SELLABLE',
        message: 'Vehicle is no longer sellable',
      });
    }
    // The buyer becomes the OWNER; on a leasing sale the driver is the main contact, so reminders reach them.
    // The parties of the previous holder end with the sale unless kept (AUT-4697).
    const ctx = { ...partyWriteContext(tenantId), leavingStock: true };
    await setOwnerInTx(
      tx,
      ctx,
      posted.vehicle_id,
      privatePartyId(posted),
      VehicleRecordSource.MANUAL,
      undefined,
      guard.keepPartyIds,
    );
    await writeSaleLeasingParties(tx, ctx, posted);

    await this.ledger.append(
      {
        vehicleId: posted.vehicle_id,
        entryType: VehicleLedgerEntryType.SALE,
        amount: posted.sale_price.negated(),
        vehicleSaleId: posted.id,
      },
      tx,
    );
  }
}

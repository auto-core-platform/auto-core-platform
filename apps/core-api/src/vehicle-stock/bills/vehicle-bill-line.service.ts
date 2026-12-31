import { ConflictException, Injectable } from '@nestjs/common';
import {
  Prisma,
  PurchasePriceChoice,
  VehicleLedgerEntryType,
} from '@prisma/client';
import {
  lockSites,
  lockSitesBeforeFinanceSettings,
} from '../../site/document-retarget.helpers.js';
import { VehicleLedgerService } from '../vehicle-ledger.service.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import {
  assertVehicleLineVat,
  vehicleLineDifference,
  type VehicleBillLine,
} from './vehicle-bill-line.js';
import {
  assertVehicleLinesFit,
  type LinkablePurchase,
} from './vehicle-bill-line.queries.js';
import { postPurchaseDifference } from './vehicle-purchase-difference.js';

type Tx = Prisma.TransactionClient;

type PostedBill = {
  id: string;
  vendor_id: string;
  legal_entity_id: string | null;
  vendor_invoice_number: string;
};

type PriceChoice = {
  vehiclePurchaseId?: string;
  priceChoice?: PurchasePriceChoice;
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** AUT-4881: books the lines of a supplier bill that name a received car. */
@Injectable()
export class VehicleBillLineService {
  constructor(private readonly ledger: VehicleLedgerService) {}

  /**
   * Locks the sites of the linked cars and returns their purchases. Sales, payments and "Rechnung abgleichen"
   * take these sites first too, so none of them runs in between. Runs before the finance settings lock. A bill is taken back at a
   * closed site too.
   */
  async lock(
    tx: Tx,
    tenantId: string,
    invoiceId: string,
    { takeBack = false } = {},
  ): Promise<string[]> {
    const lines = await tx.purchaseInvoiceLine.findMany({
      where: {
        tenant_id: tenantId,
        purchase_invoice_id: invoiceId,
        vehicle_purchase_id: { not: null },
      },
      select: {
        vehicle_purchase: {
          select: {
            id: true,
            site_id: true,
            vehicle: { select: { site_id: true } },
          },
        },
      },
    });
    const purchases = lines.flatMap((line) => line.vehicle_purchase ?? []);
    if (purchases.length === 0) return [];
    const siteIds = purchases.flatMap((purchase) =>
      [purchase.site_id, purchase.vehicle?.site_id].flatMap((id) => id ?? []),
    );
    if (takeBack) await lockSites(tx, tenantId, siteIds, 'FOR NO KEY UPDATE');
    else await lockSitesBeforeFinanceSettings(tx, tenantId, siteIds);
    return purchases.map((purchase) => purchase.id);
  }

  /**
   * Checks the linked lines once more and settles what they are above or below the received prices. Runs after
   * the finance settings lock, which the accounting export takes before it writes to the purchases.
   */
  async book(
    tx: Tx,
    tenantId: string,
    bill: PostedBill,
    postingDate: Date,
    choices: readonly PriceChoice[],
  ): Promise<void> {
    const lines = await tx.purchaseInvoiceLine.findMany({
      where: {
        tenant_id: tenantId,
        purchase_invoice_id: bill.id,
        vehicle_purchase_id: { not: null },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (lines.length === 0) return;
    await tx.vehiclePurchase.updateMany({
      where: {
        id: { in: lines.flatMap((line) => line.vehicle_purchase_id ?? []) },
        tenant_id: tenantId,
      },
      data: { updatedAt: new Date() },
    });
    const purchases = await assertVehicleLinesFit(
      tx,
      tenantId,
      { vendorId: bill.vendor_id, legalEntityId: bill.legal_entity_id },
      lines.map((line) => ({
        vehiclePurchaseId: line.vehicle_purchase_id,
        purchaseOrderItemId: line.purchase_order_item_id,
        quantity: line.quantity,
      })),
    );
    for (const line of lines) {
      const purchase = purchases.get(line.vehicle_purchase_id!)!;
      const rate = await loadSiteVatRate(tx, tenantId, purchase.site_id!);
      assertVehicleLineVat(line, purchase, rate);
      const linked = { bill, postingDate, line, purchase };
      await this.settle(tx, tenantId, linked, choices);
    }
  }

  private async settle(
    tx: Tx,
    tenantId: string,
    linked: {
      bill: PostedBill;
      postingDate: Date;
      line: VehicleBillLine;
      purchase: LinkablePurchase;
    },
    choices: readonly PriceChoice[],
  ): Promise<void> {
    const { bill, line, purchase } = linked;
    const difference = vehicleLineDifference(line, purchase);
    if (!difference) return;
    // Higher or lower: the user decides, as in "Rechnung abgleichen".
    const choice = choices.find(
      (row) => row.vehiclePurchaseId === purchase.id,
    )?.priceChoice;
    if (!choice) {
      throw new ConflictException({
        code: 'PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED',
        message: 'Choose for every difference before posting.',
      });
    }
    const complaint = choice === PurchasePriceChoice.COMPLAINT;
    const booked = complaint
      ? null
      : await postPurchaseDifference(tx, this.ledger, {
          tenantId,
          purchase,
          difference: difference.gross,
          day: isoDay(linked.postingDate),
          legalEntityId: purchase.site!.legal_entity_id,
          notes: `Bill ${bill.vendor_invoice_number.trim()}`,
          purchaseInvoiceId: bill.id,
        });
    await tx.purchaseInvoiceLine.updateMany({
      where: { id: line.id, tenant_id: tenantId },
      data: {
        price_choice: choice,
        // The supplier owes a credit only for a higher price.
        expected_credit: complaint
          ? Prisma.Decimal.max(difference.gross, 0)
          : new Prisma.Decimal(0),
        tax_check_required: booked?.taxCheckRequired ?? false,
      },
    });
  }

  /** Takes the booked differences of a cancelled or reversed bill back, in stock or on the sale the car is in now. */
  async takeBack(
    tx: Tx,
    tenantId: string,
    bill: { id: string; vendor_invoice_number: string },
    postingDate: Date,
  ): Promise<void> {
    const entries = await tx.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        purchase_invoice_id: bill.id,
        entry_type: VehicleLedgerEntryType.PURCHASE_CORRECTION,
      },
      select: {
        amount: true,
        vehicle_purchase: {
          select: {
            id: true,
            vehicle_id: true,
            site_id: true,
            purchase_price: true,
            tax_basis: true,
            site: { select: { legal_entity_id: true } },
          },
        },
      },
    });
    for (const { amount, vehicle_purchase: purchase } of entries) {
      if (!purchase) continue;
      await postPurchaseDifference(tx, this.ledger, {
        tenantId,
        purchase,
        difference: amount,
        day: isoDay(postingDate),
        legalEntityId: purchase.site!.legal_entity_id,
        notes: `Bill ${bill.vendor_invoice_number.trim()} cancelled`,
        purchaseInvoiceId: bill.id,
        takeBack: true,
      });
    }
  }
}

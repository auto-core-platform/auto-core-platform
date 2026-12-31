import { UnprocessableEntityException } from '@nestjs/common';
import {
  Prisma,
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  isBookedAsBill,
  loadBilledSellerInvoiceKeys,
} from '../payables/vehicle-payable.queries.js';

type Db = Prisma.TransactionClient | PrismaService;

export type VehicleBill = {
  vendorId: string;
  /** Null: a draft without a company takes the cars of every company. */
  legalEntityId: string | null | undefined;
};

type LinkedLine = {
  vehiclePurchaseId?: string | null;
  purchaseOrderItemId?: string | null;
  quantity: Prisma.Decimal.Value;
};

/** Received cars of this supplier and company that nothing has paid, exported or billed yet. */
export async function loadLinkablePurchases(
  db: Db,
  tenantId: string,
  bill: VehicleBill,
  ids?: readonly string[],
) {
  if (ids?.length === 0) return [];
  const sites = await db.site.findMany({
    where: {
      tenant_id: tenantId,
      ...(bill.legalEntityId ? { legal_entity_id: bill.legalEntityId } : {}),
    },
    select: { id: true },
  });
  const purchases = await db.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
      ...(ids ? { id: { in: [...ids] } } : {}),
      vendor_id: bill.vendorId,
      status: VehiclePurchaseStatus.RECEIVED,
      acquisition_kind: VehicleAcquisitionKind.DIRECT,
      payable_due_date: { not: null },
      payable_cancelled_at: null,
      export_booked_at: null,
      supplier_bill: { is: null },
      payments: { none: { cancelled_at: null } },
    },
    select: {
      id: true,
      purchase_number: true,
      make: true,
      model: true,
      site_id: true,
      vehicle_id: true,
      vendor_id: true,
      seller_invoice_number: true,
      purchase_price: true,
      tax_basis: true,
      site: { select: { legal_entity_id: true } },
    },
    orderBy: [{ received_at: 'desc' }, { id: 'asc' }],
  });
  const billed = await loadBilledSellerInvoiceKeys(db, tenantId, purchases);
  return purchases.filter((purchase) => !isBookedAsBill(billed, purchase));
}

export type LinkablePurchase = Awaited<
  ReturnType<typeof loadLinkablePurchases>
>[number];

function refuse(): never {
  throw new UnprocessableEntityException({
    code: 'PURCHASE_INVOICE_VEHICLE_NOT_LINKABLE',
    message: 'A linked vehicle purchase does not fit this bill.',
  });
}

function linkedIds(lines: readonly LinkedLine[]): string[] {
  const linked = lines.filter((line) => line.vehiclePurchaseId);
  const ids = linked.map((line) => line.vehiclePurchaseId as string);
  if (
    new Set(ids).size !== ids.length ||
    linked.some(
      (line) =>
        line.purchaseOrderItemId || new Prisma.Decimal(line.quantity).lte(0),
    )
  ) {
    refuse();
  }
  return ids;
}

/**
 * Refuses a link to a car of another supplier or company, not received, already settled or used twice. A bill
 * without a company takes the cars of one company only, else none could be assigned later.
 */
export async function assertVehicleLinesFit(
  db: Db,
  tenantId: string,
  bill: VehicleBill,
  lines: readonly LinkedLine[],
): Promise<Map<string, LinkablePurchase>> {
  const ids = linkedIds(lines);
  const purchases = await loadLinkablePurchases(db, tenantId, bill, ids);
  const companies = new Set(
    purchases.map((purchase) => purchase.site?.legal_entity_id),
  );
  if (purchases.length !== ids.length || companies.size > 1) refuse();
  return new Map(purchases.map((purchase) => [purchase.id, purchase]));
}

/** The company of a bill with cars is the one that received them. */
export async function assertVehiclesOfCompany(
  db: Pick<Prisma.TransactionClient, 'purchaseInvoiceLine'>,
  tenantId: string,
  invoiceId: string,
  legalEntityId: string | null,
): Promise<void> {
  if (!legalEntityId) return;
  const foreign = await db.purchaseInvoiceLine.count({
    where: {
      tenant_id: tenantId,
      purchase_invoice_id: invoiceId,
      vehicle_purchase: { site: { legal_entity_id: { not: legalEntityId } } },
    },
  });
  if (foreign > 0) refuse();
}

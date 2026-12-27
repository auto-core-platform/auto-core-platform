import {
  VehicleLedgerEntryType,
  VehicleSaleStatus,
  type Prisma,
  type Vehicle,
  type VehicleLedgerEntry,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { customerDisplayName } from './vehicle-reservation.js';
import { isDealerStock } from './vehicle-in-stock.js';
import { calculateGrossMargin } from './vehicle-stock-reports.math.js';
import { revenueNet } from './vehicle-stock-reports.credits.js';

type SoldSaleScope = {
  tenantId: string;
  siteId: string;
  vehicle: Pick<Vehicle, 'id' | 'inventory_role' | 'stock_status'> & {
    sales: { id: string; status: VehicleSaleStatus }[];
    ledger_entries: Pick<
      VehicleLedgerEntry,
      'entry_type' | 'vehicle_sale_id' | 'amount'
    >[];
  };
};

const SOLD_SALE_INCLUDE = {
  customer: {
    select: { company_name: true, first_name: true, last_name: true },
  },
  invoice: {
    select: {
      id: true,
      invoice_number: true,
      date: true,
      total_net: true,
      non_revenue_total: true,
    },
  },
} satisfies Prisma.VehicleSaleInclude;

/**
 * AUT-3598: the invoiced sale of a car that left the stock; null while it is stock (again).
 * `cost_basis_snapshot` and `gross_margin_eur` are removed for callers without `vehicle_stock.cost.read`.
 */
export async function findSoldSale(
  prisma: PrismaService,
  { tenantId, siteId, vehicle }: SoldSaleScope,
) {
  const { sales, ledger_entries: ledger } = vehicle;
  if (isDealerStock(vehicle)) return null;
  // `vehicle.sales` is newest first and already scoped to the site.
  const invoiced = sales.find(
    (sale) => sale.status === VehicleSaleStatus.INVOICED,
  );
  if (!invoiced) return null;
  const sale = await prisma.vehicleSale.findFirst({
    where: { id: invoiced.id, tenant_id: tenantId, site_id: siteId },
    include: SOLD_SALE_INCLUDE,
  });
  if (!sale?.invoice) return null;
  const { invoice } = sale;
  // Late cost and supplier differences booked against the sale count as in the margin report (AUT-3589).
  const cost = ledger
    .filter(
      (entry) =>
        entry.vehicle_sale_id === sale.id &&
        entry.entry_type === VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
    )
    .reduce(
      (sum, entry) => sum?.add(entry.amount) ?? null,
      sale.cost_basis_snapshot,
    );
  return {
    id: sale.id,
    sale_number: sale.sale_number,
    sold_on: invoice.date.toISOString(),
    buyer_name: customerDisplayName(sale.customer),
    sale_price: sale.sale_price.toFixed(2),
    days_to_sell: sale.days_to_sell_snapshot,
    cost_basis_snapshot: cost?.toFixed(2) ?? null,
    gross_margin_eur: cost
      ? calculateGrossMargin(revenueNet(invoice), cost).toFixed(2)
      : null,
    invoice: { id: invoice.id, invoice_number: invoice.invoice_number },
  };
}

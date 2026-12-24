import { Prisma } from '@prisma/client';
import type { VehicleStockMarginSellerTotalsDto } from './dto/vehicle-stock-reports.dto.js';
import { calculateGrossMargin } from './vehicle-stock-reports.math.js';

interface SellerSaleFigures {
  seller_employee_id: string | null;
  seller_employee: { name: string } | null;
  cost_basis_snapshot: Prisma.Decimal | null;
  /** Invoice net; negative for a credit note entry (AUT-3607). */
  net: Prisma.Decimal;
  /** Sales this entry counts as: 1 for a sale (default), -1 or 0 for a credit note. */
  count?: number;
}

/** Count, net proceeds and gross margin (sales with a known cost basis) per seller; unassigned sales form their own row, last. */
export function summarizeBySeller(
  sales: readonly SellerSaleFigures[],
): VehicleStockMarginSellerTotalsDto[] {
  const groups = new Map<
    string | null,
    {
      name: string | null;
      count: number;
      known: number;
      margin: Prisma.Decimal;
      price: Prisma.Decimal;
    }
  >();
  for (const sale of sales) {
    const key = sale.seller_employee_id;
    const group = groups.get(key) ?? {
      name: sale.seller_employee?.name ?? null,
      count: 0,
      known: 0,
      margin: new Prisma.Decimal(0),
      price: new Prisma.Decimal(0),
    };
    group.count += sale.count ?? 1;
    group.price = group.price.add(sale.net);
    if (sale.cost_basis_snapshot) {
      group.known += sale.count ?? 1;
      group.margin = group.margin.add(
        calculateGrossMargin(sale.net, sale.cost_basis_snapshot),
      );
    }
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([id, group]) => ({
      seller_employee_id: id,
      seller_name: group.name,
      count: group.count,
      gross_margin_known_count: group.known,
      gross_margin_total: group.margin.toFixed(2),
      sale_price_total: group.price.toFixed(2),
    }))
    .sort((a, b) => {
      if ((a.seller_employee_id === null) !== (b.seller_employee_id === null)) {
        return a.seller_employee_id === null ? 1 : -1;
      }
      return (a.seller_name ?? '').localeCompare(b.seller_name ?? '', 'de');
    });
}

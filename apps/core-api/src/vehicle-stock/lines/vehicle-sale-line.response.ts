import { Prisma, VehicleSaleLineType } from '@prisma/client';
import type { SaleLine } from './vehicle-sale-line.rules.js';

export type SaleLineResponse = Omit<SaleLine, 'id'> & { id: string | null };

/** The lines of the sale page. A sale without lines is read as one vehicle line with `sale_price`. */
export function toSaleLineResponses(sale: {
  sale_price: Prisma.Decimal;
  lines: readonly SaleLine[];
}): SaleLineResponse[] {
  if (sale.lines.length === 0) {
    return [
      {
        id: null,
        line_type: VehicleSaleLineType.VEHICLE,
        position: 0,
        description: '',
        quantity: new Prisma.Decimal(1),
        unit_price_gross: sale.sale_price,
        total_gross: sale.sale_price,
        discount_target_line_id: null,
      },
    ];
  }
  return sale.lines.map((line) => ({
    id: line.id,
    line_type: line.line_type,
    position: line.position,
    description: line.description,
    quantity: line.quantity,
    unit_price_gross: line.unit_price_gross,
    total_gross: line.total_gross,
    discount_target_line_id: line.discount_target_line_id,
  }));
}

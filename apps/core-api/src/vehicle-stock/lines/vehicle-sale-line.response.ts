import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
} from '@prisma/client';
import type { SaleLine } from './vehicle-sale-line.rules.js';
import {
  internalOrderOf,
  type InternalOrderLink,
} from './vehicle-sale-internal-order.js';

export type SaleLineResponse = Omit<SaleLine, 'id'> & {
  id: string | null;
  catalog_item_id: string | null;
  tax_rule: VehicleSaleLineTaxRule;
  pass_through_reference: string | null;
  internal_order: ReturnType<typeof internalOrderOf>;
};

/** The lines of the sale page. A sale without lines is read as one vehicle line with `sale_price`. */
export function toSaleLineResponses(sale: {
  sale_price: Prisma.Decimal;
  lines: readonly (SaleLine & {
    catalog_item_id?: string | null;
    pass_through_reference?: string | null;
    workshop_task_line_item?: InternalOrderLink;
  })[];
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
        catalog_item_id: null,
        tax_rule: VehicleSaleLineTaxRule.STANDARD,
        pass_through_reference: null,
        internal_order: null,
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
    catalog_item_id: line.catalog_item_id ?? null,
    tax_rule: line.tax_rule ?? VehicleSaleLineTaxRule.STANDARD,
    pass_through_reference: line.pass_through_reference ?? null,
    internal_order: internalOrderOf(line.workshop_task_line_item),
  }));
}

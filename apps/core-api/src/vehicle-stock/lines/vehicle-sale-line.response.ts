import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
  type VehicleSaleNovaSource,
} from '@prisma/client';
import {
  isNovaLine,
  novaNeedsCheck,
  readNovaInput,
  type NovaBasisInput,
  type NovaVehicle,
} from './vehicle-sale-line.nova.js';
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
  nova: NovaLineView | null;
};

/** AUT-4555: the NoVA position as the sale page shows it. */
export type NovaLineView = {
  source: VehicleSaleNovaSource;
  state: 'OK' | 'CHECK';
  rate: number | null;
  co2: number | null;
  malus: string | null;
  deduction: string | null;
  source_text: string | null;
  net_base: string | null;
  tax_date: string | null;
  paid_reason: string | null;
  warnings: string[];
};

type NovaColumns = {
  nova_source?: VehicleSaleNovaSource | null;
  nova_input?: Prisma.JsonValue;
  nova_warnings?: Prisma.JsonValue;
};

function novaView(
  line: SaleLine & NovaColumns,
  sale: Omit<NovaBasisInput, 'lines'> & { lines: readonly SaleLine[] },
): NovaLineView | null {
  if (!isNovaLine(line) || !line.nova_source) return null;
  const stored = { nova_input: line.nova_input ?? null };
  return {
    source: line.nova_source,
    state: novaNeedsCheck(stored, sale) ? 'CHECK' : 'OK',
    ...novaInputView(readNovaInput(stored)),
    warnings: (line.nova_warnings as string[] | null | undefined) ?? [],
  };
}

function novaInputView({
  explanation,
  ...input
}: ReturnType<typeof readNovaInput>) {
  const amounts = explanation ?? {
    rate: null,
    co2: null,
    malus: null,
    deduction: null,
  };
  const {
    source_text = null,
    net_base = null,
    tax_date = null,
    paid_reason = null,
  } = input;
  return { ...amounts, source_text, net_base, tax_date, paid_reason };
}

/** The lines of the sale page. A sale without lines is read as one vehicle line with `sale_price`. */
export function toSaleLineResponses(sale: {
  sale_price: Prisma.Decimal;
  vehicle?: NovaVehicle;
  handed_over_at?: Date | null;
  lines: readonly (SaleLine &
    NovaColumns & {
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
        nova: null,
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
    nova: novaView(line, {
      lines: sale.lines,
      vehicle: sale.vehicle ?? {},
      handed_over_at: sale.handed_over_at ?? null,
    }),
  }));
}

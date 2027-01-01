import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';

/**
 * AUT-644: core charge (Pfand) and Altteil VAT lines. Rules from legal memo 09 (research, not legal advice);
 * see docs/internal/02-Feature-Specs/Finance/core-charge-and-altteil-vat.md. Tax logic keys off the country of
 * the legal entity, never the customer's.
 */

/** Refundable deposits: a credit note that holds only these is an "Altteilrückgabe". */
export const DEPOSIT_LINE_KINDS: ReadonlySet<InvoiceLineKind> = new Set([
  InvoiceLineKind.CORE_CHARGE,
  InvoiceLineKind.BATTERY_DEPOSIT,
]);

/** Lines that show VAT on a core or deposit: never on a margin-scheme document. */
export const CORE_VAT_LINE_KINDS: ReadonlySet<InvoiceLineKind> = new Set([
  InvoiceLineKind.CORE_CHARGE,
  InvoiceLineKind.CORE_REFUND,
  InvoiceLineKind.BATTERY_DEPOSIT,
  InvoiceLineKind.ALTTEIL_VAT,
  InvoiceLineKind.CORE_VALUE_AT,
]);

export const BATTERY_DEPOSIT_NET_DE = new Prisma.Decimal('6.30');
export const ALTTEIL_TAX_RATE_DE = new Prisma.Decimal(19);

export const CORE_CHARGE_DESCRIPTION: Record<LegalEntityCountry, string> = {
  AT: 'Altteilpfand / Kaution Altteil',
  DE: 'Altteilpfand',
};
export const BATTERY_DEPOSIT_DESCRIPTION = 'Batteriepfand';
export const CORE_VALUE_AT_DESCRIPTION = 'Wert Altteil (Tausch)';

const money = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const euro = (value: Prisma.Decimal): string => {
  const [units, cents] = value.toFixed(2).split('.');
  return `${units.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`;
};

/** The exact wording of the DE Altteil VAT line; `listNet` only when the value is 10 % of it. */
export function altteilVatText(
  coreValue: Prisma.Decimal,
  listNet: Prisma.Decimal | null,
): string {
  const base = listNet ? ` (10 % von EUR ${euro(listNet)})` : '';
  return `zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR ${euro(coreValue)}${base}`;
}

/** UStAE 10.5 Abs. 3: an actual value wins, else 10 % of the net list price before any rebate. */
export function altteilCoreValue(input: {
  actualCoreValue: Prisma.Decimal | null;
  listUnitPrice: Prisma.Decimal;
  quantity: Prisma.Decimal;
}): { coreValue: Prisma.Decimal; listNet: Prisma.Decimal | null } {
  if (input.actualCoreValue !== null) {
    return { coreValue: money(input.actualCoreValue), listNet: null };
  }
  const listNet = money(input.listUnitPrice.mul(input.quantity));
  return { coreValue: money(listNet.mul(10).div(100)), listNet };
}

type ExchangeLineSource = {
  id?: string;
  line_kind?: InvoiceLineKind | null;
  quantity: Prisma.Decimal | number | string;
  unit_price?: Prisma.Decimal | number | string;
  tax_rate?: Prisma.Decimal | number | string | null;
  core_value_net?: Prisma.Decimal | number | string | null;
  catalog_item?: { retail_price: Prisma.Decimal } | null;
  cost_bearer?: unknown;
};

export type AltteilContext = {
  country: LegalEntityCountry;
  /** DE § 24 UStG customer: no automation, the tax adviser decides by hand. */
  flatRateFarmer: boolean;
};

/**
 * DE: one ALTTEIL_VAT line after every exchange part billed at 19 %. Its net is zero; `core_value_net` is the
 * base whose VAT is added to the total. Only that line keeps the value: an entered value stored on the part
 * line is the input here and must not be taxed a second time, or at all for a § 24 payer.
 */
export function withAltteilVatLines<T extends ExchangeLineSource>(
  lines: readonly T[],
  context: AltteilContext,
): Array<T | ReturnType<typeof altteilLine>> {
  const automatic =
    context.country === LegalEntityCountry.DE && !context.flatRateFarmer;
  return lines.flatMap((line) => {
    const billable =
      automatic &&
      line.line_kind === InvoiceLineKind.PART_EXCHANGE &&
      line.tax_rate != null &&
      ALTTEIL_TAX_RATE_DE.equals(line.tax_rate);
    const part = withoutCoreValue(line);
    return billable ? [part, altteilLine(line)] : [part];
  });
}

export type AltteilVatLine = ReturnType<typeof altteilLine>;

function withoutCoreValue<T extends ExchangeLineSource>(line: T): T {
  return line.core_value_net == null ? line : { ...line, core_value_net: null };
}

function altteilLine(line: ExchangeLineSource) {
  const { coreValue, listNet } = altteilCoreValue({
    actualCoreValue:
      line.core_value_net == null
        ? null
        : new Prisma.Decimal(line.core_value_net),
    listUnitPrice:
      line.catalog_item?.retail_price ??
      new Prisma.Decimal(line.unit_price ?? 0),
    quantity: new Prisma.Decimal(line.quantity),
  });
  return {
    type: 'FEE',
    line_kind: InvoiceLineKind.ALTTEIL_VAT,
    linked_line_id: line.id ?? null,
    description: altteilVatText(coreValue, listNet),
    quantity: new Prisma.Decimal(1),
    unit_price: new Prisma.Decimal(0),
    tax_rate: ALTTEIL_TAX_RATE_DE,
    core_value_net: coreValue,
    cost_bearer: line.cost_bearer as never,
  };
}

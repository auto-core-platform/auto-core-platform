import {
  Prisma,
  VehicleSaleLineType,
  VehicleSaleNovaSource,
  type VehicleSaleLine,
} from '@prisma/client';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import {
  getTariffVersionById,
  resolveTariffVersion,
} from '../../nova-calculator/tariff-table.js';
import type { NovaVehicleClass } from '../../nova-calculator/types.js';
import type { NovaDetails } from '../../invoices/invoice-nova.js';
import { isDiscount, type SaleLine } from './vehicle-sale-line.rules.js';

/**
 * AUT-4555: the NoVA position of a sale. The amount is only ever written by the user; a change of what it was
 * made from (`NovaBasis`) marks the position "check" until the user takes a new result or confirms the old one.
 */

/** What the amount was made from. Compared as a whole; any difference is "check". */
export type NovaBasis = {
  /** Gross of the car and the accessories after their discounts. */
  base: string;
  co2: number | null;
  handover_day: string | null;
  /** Tariff of the handover day, or of today while there is none. */
  tariff: string | null;
};

/** How a calculated amount was made, as printed below the position. */
export type NovaExplanation = {
  rate: number;
  co2: number;
  malus: string;
  deduction: string;
};

export type NovaStoredInput = {
  basis: NovaBasis;
  /** Calculator only. */
  net_base?: string;
  tax_date?: string;
  contract_date?: string | null;
  explanation?: NovaExplanation;
  /** By hand only: where the amount comes from. */
  source_text?: string;
  /** Why NoVA is billed although the car already counts as paid. */
  paid_reason?: string;
};

export type NovaVehicle = {
  co2_wltp_g_km?: number | null;
  co2_nedc_g_km?: number | null;
  nova_class?: string | null;
};

export type NovaBasisInput = {
  lines: readonly SaleLine[];
  vehicle: NovaVehicle;
  handed_over_at: Date | null;
};

export const isNovaLine = (line: Pick<SaleLine, 'line_type'>): boolean =>
  line.line_type === VehicleSaleLineType.NOVA;

export function findNovaLine<T extends Pick<SaleLine, 'line_type'>>(
  lines: readonly T[],
): T | undefined {
  return lines.find(isNovaLine);
}

/** The car and the accessories delivered with it, less their discounts; fitting and transfer are not in it. */
export function novaBaseGross(lines: readonly SaleLine[]): Prisma.Decimal {
  const inBase = new Set(
    lines
      .filter(
        (line) =>
          line.line_type === VehicleSaleLineType.VEHICLE ||
          line.line_type === VehicleSaleLineType.ACCESSORY,
      )
      .map((line) => line.id),
  );
  return lines.reduce((sum, line) => {
    if (inBase.has(line.id)) return sum.add(line.total_gross);
    return isDiscount(line) && inBase.has(line.discount_target_line_id ?? '')
      ? sum.sub(line.total_gross)
      : sum;
  }, new Prisma.Decimal(0));
}

export function novaCo2(vehicle: NovaVehicle): number | null {
  return vehicle.co2_wltp_g_km ?? vehicle.co2_nedc_g_km ?? null;
}

export function novaVehicleClass(vehicle: NovaVehicle): NovaVehicleClass {
  const value = vehicle.nova_class;
  return value === 'n1_legacy_z6' || value === 'motorcycle_z1_z2'
    ? value
    : 'passenger_z3';
}

export const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

export function novaBasis(
  sale: NovaBasisInput,
  today = viennaToday(),
): NovaBasis {
  const handoverDay = sale.handed_over_at ? isoDay(sale.handed_over_at) : null;
  return {
    base: novaBaseGross(sale.lines).toFixed(2),
    co2: novaCo2(sale.vehicle),
    handover_day: handoverDay,
    tariff:
      resolveTariffVersion(novaVehicleClass(sale.vehicle), handoverDay ?? today)
        ?.id ?? null,
  };
}

export function readNovaInput(
  line: Pick<VehicleSaleLine, 'nova_input'>,
): NovaStoredInput {
  return line.nova_input as unknown as NovaStoredInput;
}

export function novaNeedsCheck(
  line: Pick<VehicleSaleLine, 'nova_input'>,
  sale: NovaBasisInput,
): boolean {
  const stored = readNovaInput(line).basis;
  const current = novaBasis(sale);
  return (
    stored.base !== current.base ||
    stored.co2 !== current.co2 ||
    stored.handover_day !== current.handover_day ||
    stored.tariff !== current.tariff
  );
}

/** Rate, CO₂ value, malus and deduction of a calculator result; an exempt car has neither of the last two. */
export function novaExplanation(result: {
  tariffVersionId: string;
  ratePercentApplied: number;
  effectiveCo2GramsPerKm: number;
  appliedRuleIds: string[];
}): NovaExplanation {
  const tariff = getTariffVersionById(result.tariffVersionId);
  const applied = (rule: string) => result.appliedRuleIds.includes(rule);
  const malus =
    tariff && applied('tariff.malus_per_gram')
      ? (result.effectiveCo2GramsPerKm - tariff.malus_threshold_g) *
        tariff.malus_eur_per_g
      : 0;
  const deduction =
    tariff && applied('tariff.flat_deduction') ? tariff.flat_deduction_eur : 0;
  return {
    rate: result.ratePercentApplied,
    co2: result.effectiveCo2GramsPerKm,
    malus: malus.toFixed(2),
    deduction: deduction.toFixed(2),
  };
}

export function novaDetails(
  line: Pick<VehicleSaleLine, 'nova_source' | 'nova_input'>,
): NovaDetails {
  const input = readNovaInput(line);
  return line.nova_source === VehicleSaleNovaSource.CALCULATOR &&
    input.explanation
    ? { source: 'CALCULATOR', ...input.explanation }
    : { source: 'MANUAL', source_text: input.source_text ?? '' };
}

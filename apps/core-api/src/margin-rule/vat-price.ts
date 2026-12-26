/** VAT arithmetic for part prices, in whole cents and half-up like the invoice. */

const toCents = (value: number): number => Math.round(value * 100);

/** `taxRatePercent` as basis points added to 100 %: 20 → 12000. */
const factor = (taxRatePercent: number): number =>
  10000 + Math.round(taxRatePercent * 100);

export function grossFromNet(net: number, taxRatePercent: number): number {
  return Math.round((toCents(net) * factor(taxRatePercent)) / 10000) / 100;
}

export function netFromGross(gross: number, taxRatePercent: number): number {
  return Math.round((toCents(gross) * 10000) / factor(taxRatePercent)) / 100;
}

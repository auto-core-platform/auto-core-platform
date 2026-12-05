import { Prisma } from '@prisma/client';

export type PackageLineDraft = {
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  /** TEXT items never carry a price. */
  priced: boolean;
};

const CENT = new Prisma.Decimal('0.01');

function cents(value: Prisma.Decimal): bigint {
  return BigInt(
    value.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0),
  );
}

/**
 * Spreads the fixed net price over the priced lines in proportion to their list line total
 * (equal shares when every list total is 0), in whole cents, so the lines sum to exactly the
 * fixed price. The cent remainder goes to the last priced line. A line whose quantity cannot
 * represent its share at 2 decimals keeps the closest unit price; the returned `residual` is
 * the (signed) difference the caller must settle on a separate quantity-1 line.
 */
export function distributeFixedPrice(
  lines: PackageLineDraft[],
  fixedPriceNet: Prisma.Decimal,
): { unitPrices: Prisma.Decimal[]; residual: Prisma.Decimal } {
  const pricedIdx = lines
    .map((line, index) => (line.priced && line.quantity.gt(0) ? index : -1))
    .filter((index) => index >= 0);
  const unitPrices = lines.map(() => new Prisma.Decimal(0));
  if (pricedIdx.length === 0) {
    return { unitPrices, residual: fixedPriceNet };
  }
  const listTotals = pricedIdx.map((i) =>
    lines[i].quantity.mul(lines[i].unit_price),
  );
  const listSum = listTotals.reduce(
    (sum, v) => sum.add(v),
    new Prisma.Decimal(0),
  );
  const target = cents(fixedPriceNet);
  const shares: bigint[] = [];
  let allocated = 0n;
  pricedIdx.forEach((_, k) => {
    const share = listSum.gt(0)
      ? cents(fixedPriceNet.mul(listTotals[k]).div(listSum))
      : target / BigInt(pricedIdx.length);
    shares.push(share);
    allocated += share;
  });
  const last = shares.length - 1;
  const remainder = shares[last] + target - allocated;
  // Never a negative share; any difference settles on the residual line.
  shares[last] = remainder < 0n ? 0n : remainder;

  let actual = new Prisma.Decimal(0);
  pricedIdx.forEach((lineIndex, k) => {
    const lineTotal = new Prisma.Decimal(shares[k].toString()).mul(CENT);
    const unit = lineTotal
      .div(lines[lineIndex].quantity)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    unitPrices[lineIndex] = unit;
    actual = actual.add(unit.mul(lines[lineIndex].quantity));
  });
  return {
    unitPrices,
    residual: fixedPriceNet
      .sub(actual)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  };
}

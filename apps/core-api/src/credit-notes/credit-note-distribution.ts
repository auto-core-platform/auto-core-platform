import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** How the entered total discount is read: gross euros, net euros, or percent of the remaining net. */
export const CREDIT_DISTRIBUTION_UNITS = ['GROSS', 'NET', 'PERCENT'] as const;
export type CreditDistributionUnit = (typeof CREDIT_DISTRIBUTION_UNITS)[number];

export type DistributionCandidate = {
  originalItemId: string;
  rate: string;
  /** Net still creditable on the line; a share never exceeds it. */
  cap: Prisma.Decimal;
};

export type NetShare = { originalItemId: string; netAmount: Prisma.Decimal };

type Cap = { id: string; cents: number };
type RateGroup = { rate: string; caps: Cap[]; max: number };

/** Gross of one VAT rate (quantity credits of that rate included) when the lines get these net cents. */
export type RateGross = (
  rate: string,
  netByLine: Map<string, number>,
) => number;

/** Half-width (in net cents) searched around the proportional share of a rate to hit a gross target. */
const SEARCH_WINDOW = 12;

const toCents = (value: Prisma.Decimal): number =>
  value.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();

export const fromCents = (cents: number): Prisma.Decimal =>
  new Prisma.Decimal(cents).div(100);

const sum = (values: number[]): number =>
  values.reduce((total, value) => total + value, 0);

function limitExceeded() {
  return new ConflictException({
    code: 'CREDIT_LIMIT_EXCEEDED',
    message: 'The discount exceeds the remaining creditable amount.',
  });
}

/** Splits `total` cents in proportion to the caps (largest remainder), never above a cap. */
export function splitProportionally(
  total: number,
  caps: readonly Cap[],
): Map<string, number> {
  const capSum = sum(caps.map((cap) => cap.cents));
  if (total >= capSum) return new Map(caps.map((cap) => [cap.id, cap.cents]));
  const shares = caps.map((cap) => {
    const exact = new Prisma.Decimal(total).mul(cap.cents).div(capSum);
    const floor = exact.floor().toNumber();
    return { id: cap.id, floor, remainder: exact.sub(floor).toNumber() };
  });
  const byRemainder = [...shares].sort(
    (a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id),
  );
  const open = total - sum(shares.map((share) => share.floor));
  const bumped = new Set(byRemainder.slice(0, open).map((share) => share.id));
  return new Map(
    shares.map((share) => [
      share.id,
      share.floor + (bumped.has(share.id) ? 1 : 0),
    ]),
  );
}

/** Lines per VAT rate; a rate never takes more than `rateLimit` (a negative line shrinks the invoice bucket). */
function groupByRate(
  candidates: readonly DistributionCandidate[],
  rateLimit: (rate: string) => Prisma.Decimal | null,
): RateGroup[] {
  const groups = new Map<string, Cap[]>();
  for (const candidate of candidates) {
    const caps = groups.get(candidate.rate) ?? [];
    caps.push({ id: candidate.originalItemId, cents: toCents(candidate.cap) });
    groups.set(candidate.rate, caps);
  }
  return [...groups].map(([rate, caps]) => {
    const limit = rateLimit(rate);
    const capSum = sum(caps.map((cap) => cap.cents));
    const max = limit ? Math.max(0, Math.min(capSum, toCents(limit))) : capSum;
    return { rate, caps, max };
  });
}

const rateCaps = (groups: readonly RateGroup[]): Cap[] =>
  groups.map((group) => ({ id: group.rate, cents: group.max }));

function splitRates(
  groups: readonly RateGroup[],
  netByRate: Map<string, number>,
): Map<string, number> {
  return new Map(
    groups.flatMap((group) => [
      ...splitProportionally(netByRate.get(group.rate) ?? 0, group.caps),
    ]),
  );
}

function percentShares(
  groups: readonly RateGroup[],
  percent: Prisma.Decimal,
): Map<string, number> {
  const shares = new Map<string, number>();
  for (const group of groups) {
    const lines = group.caps.map(
      (cap) =>
        [
          cap.id,
          new Prisma.Decimal(cap.cents)
            .mul(percent)
            .div(100)
            .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
            .toNumber(),
        ] as const,
    );
    if (sum(lines.map(([, cents]) => cents)) > group.max) throw limitExceeded();
    for (const [id, cents] of lines) shares.set(id, cents);
  }
  return shares;
}

type Pick = { gross: number; deviation: number; nets: Map<string, number> };

/** Net cents of this rate near its proportional share, with the gross each of them produces. */
function rateOptions(group: RateGroup, ideal: number, grossOf: RateGross) {
  const from = Math.max(0, ideal - SEARCH_WINDOW);
  const to = Math.min(group.max, ideal + SEARCH_WINDOW);
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const net = from + index;
    return {
      net,
      gross: grossOf(group.rate, splitProportionally(net, group.caps)),
      deviation: Math.abs(net - ideal),
    };
  });
}

/** Cheapest combination per reachable gross sum over all rates. */
function combineRates(
  groups: readonly RateGroup[],
  ideal: Map<string, number>,
  grossOf: RateGross,
): Pick[] {
  let picks: Pick[] = [{ gross: 0, deviation: 0, nets: new Map() }];
  for (const group of groups) {
    const options = rateOptions(group, ideal.get(group.rate) ?? 0, grossOf);
    const byGross = new Map<number, Pick>();
    for (const pick of picks) {
      for (const option of options) {
        const gross = pick.gross + option.gross;
        const deviation = pick.deviation + option.deviation;
        const known = byGross.get(gross);
        if (known && known.deviation <= deviation) continue;
        const nets = new Map(pick.nets).set(group.rate, option.net);
        byGross.set(gross, { gross, deviation, nets });
      }
    }
    picks = [...byGross.values()];
  }
  return picks;
}

/**
 * Net shares whose gross, on top of the quantity credits, is the entered gross discount to the cent. With some
 * rates a cent value cannot be produced at all (13 % never yields 100,00); then the next lower one is taken.
 */
function grossShares(
  groups: readonly RateGroup[],
  discount: number,
  grossOf: RateGross,
): Map<string, number> {
  const rateSum = (netByRate: (group: RateGroup) => number) =>
    sum(
      groups.map((group) =>
        grossOf(group.rate, splitProportionally(netByRate(group), group.caps)),
      ),
    );
  const base = rateSum(() => 0);
  const span = rateSum((group) => group.max) - base;
  if (discount > span) throw limitExceeded();
  const netMax = sum(groups.map((group) => group.max));
  const ideal = splitProportionally(
    Math.round((netMax * discount) / span),
    rateCaps(groups),
  );
  const goal = base + discount;
  const best = combineRates(groups, ideal, grossOf)
    .filter((pick) => pick.gross <= goal)
    .sort((a, b) => b.gross - a.gross)[0];
  if (!best) throw limitExceeded();
  return splitRates(groups, best.nets);
}

function netShares(
  groups: readonly RateGroup[],
  net: number,
): Map<string, number> {
  if (net > sum(groups.map((group) => group.max))) throw limitExceeded();
  return splitRates(groups, splitProportionally(net, rateCaps(groups)));
}

/** Spreads one total discount over the lines and VAT rates, in proportion to what is left on each line. */
export function distributeCreditDiscount(input: {
  unit: CreditDistributionUnit;
  value: Prisma.Decimal;
  candidates: readonly DistributionCandidate[];
  rateLimit: (rate: string) => Prisma.Decimal | null;
  grossOf: RateGross;
}): NetShare[] {
  const groups = groupByRate(input.candidates, input.rateLimit);
  if (sum(groups.map((group) => group.max)) === 0) throw limitExceeded();
  const shares =
    input.unit === 'PERCENT'
      ? percentShares(groups, input.value)
      : input.unit === 'NET'
        ? netShares(groups, toCents(input.value))
        : grossShares(groups, toCents(input.value), input.grossOf);
  return input.candidates.flatMap(({ originalItemId }) => {
    const cents = shares.get(originalItemId) ?? 0;
    return cents > 0 ? [{ originalItemId, netAmount: fromCents(cents) }] : [];
  });
}

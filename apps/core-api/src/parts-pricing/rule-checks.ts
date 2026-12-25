import { BadRequestException } from '@nestjs/common';
import type { PriceRuleDto } from './dto/price-group.dto.js';

function invalid(): BadRequestException {
  return new BadRequestException({
    code: 'PARTS_PRICING_RULE_INVALID',
    message: 'A price rule is invalid.',
  });
}

type Window = { from: number | string | null; to: number | string | null };

function rangeIsInvalid(rule: PriceRuleDto): boolean {
  const hasRange = rule.range_min != null || rule.range_max != null;
  const rangeWithoutBasis = hasRange && !rule.range_basis;
  const emptyRange =
    rule.range_min != null &&
    rule.range_max != null &&
    rule.range_min >= rule.range_max;
  return rangeWithoutBasis || emptyRange;
}

export function ruleIsInvalid(rule: PriceRuleDto): boolean {
  const emptyDates =
    !!rule.valid_from && !!rule.valid_to && rule.valid_from > rule.valid_to;
  // A price list only with the price list basis, and always with it.
  const listMismatch = (rule.basis === 'PRICE_LIST') !== !!rule.price_list_id;
  return rangeIsInvalid(rule) || emptyDates || listMismatch;
}

/** Sequence unique, ranges and dates not empty, price list exactly for the price list basis. */
export function assertRulesValid(rules: PriceRuleDto[]): void {
  const sequences = new Set(rules.map((rule) => rule.sequence));
  if (sequences.size !== rules.length || rules.some(ruleIsInvalid)) {
    throw invalid();
  }
}

/** `open` says whether the upper bound belongs to the window (dates) or not (price ranges). */
function intersects(a: Window, b: Window, inclusive: boolean): boolean {
  const before = (to: Window['to'], from: Window['from']) =>
    to !== null && from !== null && (inclusive ? to < from : to <= from);
  return !before(a.to, b.from) && !before(b.to, a.from);
}

function same<T>(a: T | null | undefined, b: T | null | undefined): boolean {
  return a == null || b == null || a === b;
}

function rangeOf(rule: PriceRuleDto): Window {
  return { from: rule.range_min ?? null, to: rule.range_max ?? null };
}

function datesOf(rule: PriceRuleDto): Window {
  return {
    from: rule.valid_from?.slice(0, 10) ?? null,
    to: rule.valid_to?.slice(0, 10) ?? null,
  };
}

function overlap(a: PriceRuleDto, b: PriceRuleDto): boolean {
  const rangesApart =
    a.range_basis === b.range_basis &&
    !intersects(rangeOf(a), rangeOf(b), false);
  return (
    same(a.brand_id, b.brand_id) &&
    same(a.parts_group_id, b.parts_group_id) &&
    same(a.revenue_group_id, b.revenue_group_id) &&
    intersects(datesOf(a), datesOf(b), true) &&
    !rangesApart
  );
}

/** Pairs of rules that can match the same part; the earlier one wins. */
export function findOverlaps(
  rules: PriceRuleDto[],
): { first_sequence: number; second_sequence: number }[] {
  const sorted = [...rules].sort((a, b) => a.sequence - b.sequence);
  return sorted.flatMap((first, index) =>
    sorted
      .slice(index + 1)
      .filter((second) => overlap(first, second))
      .map((second) => ({
        first_sequence: first.sequence,
        second_sequence: second.sequence,
      })),
  );
}

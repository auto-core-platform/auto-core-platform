import { BadRequestException } from '@nestjs/common';

export const MARGIN_RULE_MARKUP_REQUIRED = 'MARGIN_RULE_MARKUP_REQUIRED';
export const MARGIN_RULE_PRIORITY_DUPLICATE = 'MARGIN_RULE_PRIORITY_DUPLICATE';

/** Two rules with the same priority would be ordered by DB luck, so the priority must be unique. */
export function assertPriorityFree(priorityTaken: boolean): void {
  if (priorityTaken) {
    throw new BadRequestException({
      code: MARGIN_RULE_PRIORITY_DUPLICATE,
      message: 'Another margin rule already uses this priority',
    });
  }
}

/** A rule needs a markup unless it prefers the supplier RRP (markup is then the fallback). */
export function assertMarkupOrRrp(
  markupPercent: number | null | undefined,
  useSupplierRrp: boolean,
): void {
  if (markupPercent == null && !useSupplierRrp) {
    throw new BadRequestException({
      code: MARGIN_RULE_MARKUP_REQUIRED,
      message: 'A markup is required unless the supplier RRP is preferred',
    });
  }
}

/** Validates the resulting state of an update (patched fields over the stored rule). */
export function assertMarkupOrRrpOnUpdate(
  dto: { markup_percent?: number | null; use_supplier_rrp?: boolean },
  existing: {
    markup_percent: { toString(): string } | null;
    use_supplier_rrp: boolean;
  },
): void {
  const markup =
    dto.markup_percent !== undefined
      ? dto.markup_percent
      : existing.markup_percent != null
        ? Number(existing.markup_percent)
        : null;
  assertMarkupOrRrp(markup, dto.use_supplier_rrp ?? existing.use_supplier_rrp);
}

import { InvoiceStatus, Prisma, type DiscountType } from '@prisma/client';

/** AUT-4829: what the hint on a draft says about the discount of the credited invoice. */
export type DiscountTakeover = {
  invoice_number: string;
  type: DiscountType;
  /** Percent, or EUR net. */
  value: string;
  /** False: the draft has no discount. */
  taken_over: boolean;
};

type StoredDiscount = {
  global_discount_type?: DiscountType | null;
  global_discount_value?: Prisma.Decimal | number | string | null;
};

export type DiscountSource = StoredDiscount & {
  invoice_number?: string | null;
};

/** The credited invoice a draft names in its hint; needed by every read that answers with the draft. */
export const DISCOUNT_SOURCE_INCLUDE = {
  discount_source_invoice: {
    select: {
      invoice_number: true,
      global_discount_type: true,
      global_discount_value: true,
    },
  },
} satisfies Prisma.InvoiceInclude;

/** No hint when the draft has another discount: then the user changed it. */
export function presentDiscountTakeover(
  draft: StoredDiscount,
  source: DiscountSource | null | undefined,
): DiscountTakeover | undefined {
  if (
    !source?.invoice_number ||
    !source.global_discount_type ||
    source.global_discount_value == null
  ) {
    return undefined;
  }
  const value = new Prisma.Decimal(source.global_discount_value);
  const takeover = {
    invoice_number: source.invoice_number,
    type: source.global_discount_type,
    value: value.toFixed(2),
  };
  if (!draft.global_discount_type) return { ...takeover, taken_over: false };
  const same =
    draft.global_discount_type === source.global_discount_type &&
    value.equals(draft.global_discount_value ?? 0);
  return same ? { ...takeover, taken_over: true } : undefined;
}

/** The hint as a field of an invoice answer; an issued invoice has none. */
export function discountTakeoverPart(
  invoice: StoredDiscount & {
    status?: InvoiceStatus;
    discount_source_invoice?: DiscountSource | null;
  },
): { discount_takeover?: DiscountTakeover } {
  if (invoice.status !== InvoiceStatus.DRAFT) return {};
  const takeover = presentDiscountTakeover(
    invoice,
    invoice.discount_source_invoice,
  );
  return takeover ? { discount_takeover: takeover } : {};
}

import { UnprocessableEntityException } from '@nestjs/common';
import { InvoiceTaxMode, Prisma, type DiscountType } from '@prisma/client';
import { resolvePatchedDiscount } from '../../invoices/invoice-discount.helpers.js';
import { lineNetBeforeGlobalDiscount } from '../../invoices/invoice-snapshot-v2.js';
import type { UpdateInvoiceDraftDto } from '../dto/update-invoice-draft.dto.js';
import type { FormattedInvoiceItem } from './invoice-line-items.helpers.js';

type StoredDraft = {
  tax_mode: InvoiceTaxMode;
  global_discount_type: DiscountType | null;
  global_discount_value: Prisma.Decimal | null;
  global_discount_target_gross?: Prisma.Decimal | null;
};

type SentGlobalDiscount = Pick<
  UpdateInvoiceDraftDto,
  'globalDiscountType' | 'globalDiscountValue'
>;

function netBeforeGlobalDiscount(
  items: readonly FormattedInvoiceItem[],
): Prisma.Decimal {
  return items.reduce(
    (sum, item) =>
      sum.add(
        lineNetBeforeGlobalDiscount({
          quantity: new Prisma.Decimal(item.quantity as Prisma.Decimal),
          unitPrice: new Prisma.Decimal(item.unit_price as Prisma.Decimal),
          lineDiscountType: item.line_discount_type ?? null,
          lineDiscountValue:
            item.line_discount_value == null
              ? null
              : new Prisma.Decimal(item.line_discount_value as Prisma.Decimal),
        }),
      ),
    new Prisma.Decimal(0),
  );
}

/**
 * AUT-3341: the whole-invoice discount of a draft save. `amounts` go into the totals; `headerFor` checks a sent
 * discount against the saved lines and returns the columns to write. Nothing sent keeps the stored discount.
 */
export function draftGlobalDiscount(
  sent: SentGlobalDiscount,
  draft: StoredDraft,
) {
  const { globalDiscountType: type, globalDiscountValue: value } = sent;
  if (type === undefined && value === undefined) {
    return {
      amounts: {
        globalDiscountType: draft.global_discount_type,
        globalDiscountValue: draft.global_discount_value,
        globalDiscountTargetGross: draft.global_discount_target_gross,
      },
      headerFor: () => ({}),
    };
  }
  const none = value === 0 || (type === null && value === null);
  if (!none && draft.tax_mode !== InvoiceTaxMode.STANDARD) {
    throw new UnprocessableEntityException({
      code: 'INVOICE_DISCOUNT_INVALID',
      message: 'Discounts are only supported on STANDARD tax-mode invoices.',
    });
  }
  const amounts = {
    globalDiscountType: none ? null : (type ?? null),
    globalDiscountValue:
      none || value == null ? null : new Prisma.Decimal(value),
  };
  return {
    amounts,
    headerFor: (items: readonly FormattedInvoiceItem[]) => {
      const checked = resolvePatchedDiscount(
        'Global',
        none ? null : type,
        none ? null : value,
        null,
        null,
        netBeforeGlobalDiscount(items),
      );
      return {
        global_discount_type: checked.type,
        global_discount_value: checked.value,
        // A discount from the editor replaces an agreed final price.
        global_discount_target_gross: null,
      };
    },
  };
}

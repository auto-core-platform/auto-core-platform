import { BadRequestException } from '@nestjs/common';
import { LegalEntityCountry } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from './sales-order-update.helpers.js';

type ItemToValidate = {
  description: string;
  quantity: unknown;
  taxRate?: unknown;
};

type DecimalLike = { toString(): string };

/** VAT rates an invoice line may carry, per legal entity country (AUT-1607). */
export function allowedInvoiceTaxRates(
  country: LegalEntityCountry | null | undefined,
): readonly number[] {
  return SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[
    country ?? LegalEntityCountry.AT
  ];
}

/** Country of the invoice's legal entity (own, else its site's); null when none is set. */
export async function resolveInvoiceTaxCountry(
  prisma: Pick<PrismaService, 'legalEntity' | 'site'>,
  tenantId: string,
  invoice: { legal_entity_id?: string | null; site_id?: string | null },
): Promise<LegalEntityCountry | null> {
  if (invoice.legal_entity_id) {
    const entity = await prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: invoice.legal_entity_id },
      select: { country_iso: true },
    });
    return entity?.country_iso ?? null;
  }
  if (invoice.site_id) {
    const site = await prisma.site.findFirst({
      where: { tenant_id: tenantId, id: invoice.site_id },
      select: { legal_entity: { select: { country_iso: true } } },
    });
    return site?.legal_entity?.country_iso ?? null;
  }
  return null;
}

/** Throws 400 `INVOICE_ITEM_TAX_RATE_NOT_ALLOWED` naming the 1-based line position. */
export function assertInvoiceLineTaxRateAllowed(
  taxRate: unknown,
  lineIndex: number,
  allowedRates: readonly number[],
): void {
  const rate = Number(String(taxRate));
  if (!allowedRates.includes(rate)) {
    throw new BadRequestException({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      message: `The VAT rate of line ${lineIndex + 1} must be one of ${allowedRates.join(', ')} percent.`,
      line: lineIndex + 1,
      rates: allowedRates.join(', '),
    });
  }
}

export function assertInvoiceItemsValid(
  items: ItemToValidate[],
  allowedTaxRates: readonly number[],
): void {
  for (const [index, item] of items.entries()) {
    if (typeof item.description !== 'string' || !item.description.trim()) {
      throw new BadRequestException({
        code: 'INVOICE_ITEM_DESCRIPTION_REQUIRED',
        message: 'Every invoice line needs a description.',
      });
    }
    if (!(Number(String(item.quantity)) > 0)) {
      throw new BadRequestException({
        code: 'INVOICE_ITEM_QUANTITY_INVALID',
        message: 'Invoice line quantity must be greater than zero.',
      });
    }
    assertInvoiceLineTaxRateAllowed(item.taxRate, index, allowedTaxRates);
  }
}

export function assertInvoiceTotalNotNegative(totalGross: DecimalLike): void {
  if (Number(totalGross.toString()) < 0) {
    throw new BadRequestException({
      code: 'INVOICE_TOTAL_NEGATIVE',
      message:
        'An invoice total cannot be negative. Use a credit note for corrections.',
    });
  }
}

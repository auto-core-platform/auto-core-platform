import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Order item with what is needed to tell its company (legal entity of the order's site) and to name it. */
export const COMPANY_LINE_SELECT = {
  catalog_item: { select: { name: true } },
  purchase_order: {
    select: {
      order_number: true,
      site: { select: { legal_entity_id: true } },
    },
  },
} satisfies Prisma.PurchaseOrderItemSelect;

export type CompanyLine = {
  catalog_item?: { name?: string } | null;
  purchase_order?: {
    order_number?: string;
    site?: { legal_entity_id: string } | null;
  } | null;
};

export const OTHER_COMPANY_RECEIPT_CODE =
  'PURCHASE_INVOICE_RECEIPT_OF_OTHER_COMPANY';

const companyOf = (line: CompanyLine) =>
  line.purchase_order?.site?.legal_entity_id;

/**
 * AUT-4592: the lines that do not fit the company of the bill. Orders without a site have no company and
 * always fit. For a bill without a company (old data), all sited lines are named when they mix companies.
 */
export function linesOfOtherCompany(
  lines: CompanyLine[],
  billCompanyId: string | null | undefined,
): CompanyLine[] {
  const sited = lines.filter((line) => companyOf(line));
  if (billCompanyId) {
    return sited.filter((line) => companyOf(line) !== billCompanyId);
  }
  return new Set(sited.map(companyOf)).size > 1 ? sited : [];
}

/** "Oil filter (PO-2026-0001)", used in the error and in the report of existing bills. */
export function describeCompanyLine(line: CompanyLine): string {
  return `${line.catalog_item?.name ?? '?'} (${line.purchase_order?.order_number ?? '?'})`;
}

export function assertLinesOfBillCompany(
  lines: CompanyLine[],
  billCompanyId: string | null | undefined,
): void {
  // A bill without a company (old data) has no "other" company; the report still lists mixed ones.
  if (!billCompanyId) return;
  const foreign = linesOfOtherCompany(lines, billCompanyId);
  if (foreign.length === 0) return;
  const names = foreign.map(describeCompanyLine).join(', ');
  throw new UnprocessableEntityException({
    code: OTHER_COMPANY_RECEIPT_CODE,
    message: `These lines belong to another company: ${names}`,
    lines: names,
  });
}

/** The same check for the stored lines of a bill (posting and change of the company). */
export async function assertStoredLinesOfBillCompany(
  client: Pick<Prisma.TransactionClient, 'purchaseInvoiceLine'>,
  tenantId: string,
  invoiceId: string,
  billCompanyId: string | null | undefined,
): Promise<void> {
  const lines = await client.purchaseInvoiceLine.findMany({
    where: {
      purchase_invoice_id: invoiceId,
      tenant_id: tenantId,
      purchase_order_item_id: { not: null },
    },
    select: { purchase_order_item: { select: COMPANY_LINE_SELECT } },
  });
  assertLinesOfBillCompany(
    (lines ?? []).flatMap((line) =>
      line.purchase_order_item ? [line.purchase_order_item] : [],
    ),
    billCompanyId,
  );
}

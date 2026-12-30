import { Injectable, NotFoundException } from '@nestjs/common';
import {
  type LegalEntityCountry,
  Prisma,
  type PurchaseTaxCode,
} from '@prisma/client';
import { isEuCountry } from '../../invoices/tax-case/eu-vat-id.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { findActiveBillOfReceipt } from '../../purchase/purchase-invoice-e-invoice.js';
import { purchaseTaxPolicyForCountry } from '../../purchase/purchase-invoice.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { SupplierEInvoiceAccess } from './supplier-e-invoice-access.js';
import {
  purchaseTaxOf,
  type SupplierEInvoiceContent,
  type SupplierEInvoiceContentLine,
} from './supplier-e-invoice-content.js';
import {
  loadMatchPool,
  type OrderLineFacts,
} from './supplier-e-invoice-match.loader.js';
import {
  type LineMatch,
  matchInvoiceLines,
} from './supplier-e-invoice-match.js';
import type {
  SupplierEInvoiceComparisonDto,
  SupplierEInvoiceComparisonLineDto,
} from './supplier-e-invoice.dto.js';

import Decimal = Prisma.Decimal;

type PurchaseTax = { taxCode: PurchaseTaxCode; taxRate: string };

const BILL_SELECT = {
  id: true,
  vendor_id: true,
  vendor: { select: { address_country: true, vat_id: true } },
  lines: {
    where: { e_invoice_line_no: { not: null } },
    select: {
      e_invoice_line_no: true,
      assignment_open: true,
      purchase_order_item_id: true,
    },
  },
} satisfies Prisma.PurchaseInvoiceSelect;

type BillLine = Prisma.PurchaseInvoiceGetPayload<{
  select: typeof BILL_SELECT;
}>['lines'][number];

/** Compares the lines of the file with the order lines of the bill made from it (AUT-4302). */
@Injectable()
export class SupplierEInvoiceComparisonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly siteContext: SiteContextService,
    private readonly access: SupplierEInvoiceAccess,
  ) {}

  async compare(receiptId: string): Promise<SupplierEInvoiceComparisonDto> {
    const receipt = await this.access.requireReceipt(receiptId);
    const { tenant_id: tenantId, legal_entity_id: legalEntityId } = receipt;
    const active = await findActiveBillOfReceipt(
      this.prisma,
      tenantId,
      receiptId,
    );
    const bill =
      active &&
      (await this.prisma.purchaseInvoice.findFirst({
        where: { id: active.id, tenant_id: tenantId },
        select: BILL_SELECT,
      }));
    if (!bill) throw new NotFoundException('Purchase bill not found');
    // Written only by the check service, in this shape.
    const content =
      receipt.content as unknown as SupplierEInvoiceContent | null;
    // A bill that was attached by hand has no lines of the file.
    if (!content || bill.lines.length === 0) return { lines: [] };

    const [pool, company] = await Promise.all([
      loadMatchPool(this.prisma, {
        tenantId,
        vendorId: bill.vendor_id,
        legalEntityId,
        siteIds: await this.siteContext.listAuthorizedSiteIds(),
        billId: bill.id,
      }),
      this.prisma.legalEntity.findFirstOrThrow({
        where: { id: legalEntityId, tenant_id: tenantId },
        select: { country_iso: true },
      }),
    ]);
    const expected = defaultPurchaseTax(bill.vendor, company.country_iso);
    const matches = new Map(
      matchInvoiceLines(content, pool).map((match) => [match.lineNo, match]),
    );
    return {
      lines: content.lines.flatMap((line) => {
        const billLines = bill.lines.filter(
          (billLine) => billLine.e_invoice_line_no === line.no,
        );
        const match = matches.get(line.no);
        return match && billLines.length > 0
          ? [compareLine(line, billLines, match, pool.facts, expected)]
          : [];
      }),
    };
  }
}

function compareLine(
  line: SupplierEInvoiceContentLine,
  billLines: BillLine[],
  match: LineMatch,
  facts: ReadonlyMap<string, OrderLineFacts>,
  expected: PurchaseTax,
): SupplierEInvoiceComparisonLineDto {
  const isOpen = billLines.some((billLine) => billLine.assignment_open);
  const itemIds = [
    ...new Set(billLines.flatMap((it) => it.purchase_order_item_id ?? [])),
  ];
  // A line that was split over several order lines has no single quantity or price.
  const order = itemIds.length === 1 ? facts.get(itemIds[0]) : undefined;
  return {
    lineNo: line.no,
    reason: visibleReason(match, isOpen, itemIds.length > 0),
    candidateItemIds: isOpen ? match.candidateItemIds : [],
    fileQuantity: line.quantity,
    fileUnitCode: line.unitCode,
    fileNetAmount: line.netAmount ?? '0.00',
    deliveredQuantity: order
      ? Decimal.max(order.received.minus(order.billedElsewhere), 0).toString()
      : null,
    orderedUnitPrice: order?.unitPrice?.toString() ?? null,
    tax: taxDifference(line, expected),
  };
}

/** A line that a person has settled asks nothing more; a missing part number stays a hint. */
function visibleReason(
  { reason }: LineMatch,
  isOpen: boolean,
  hasOrder: boolean,
): LineMatch['reason'] {
  if (isOpen) return reason;
  return reason === 'NO_PART_NUMBER' && !hasOrder ? reason : null;
}

function taxDifference(
  line: SupplierEInvoiceContentLine,
  expected: PurchaseTax,
): SupplierEInvoiceComparisonLineDto['tax'] {
  const file = purchaseTaxOf(line);
  if (
    !file ||
    (file.taxCode === expected.taxCode && file.taxRate === expected.taxRate)
  ) {
    return null;
  }
  return {
    fileCode: file.taxCode,
    fileRate: file.taxRate,
    expectedCode: expected.taxCode,
    expectedRate: expected.taxRate,
  };
}

/** The tax a new bill line of this vendor starts with; the same rule as in the bill form. */
export function defaultPurchaseTax(
  vendor: { address_country: string | null; vat_id: string | null },
  companyCountry: LegalEntityCountry,
): PurchaseTax {
  const country = vendor.address_country?.trim().toUpperCase();
  if (country && country !== companyCountry) {
    if (!isEuCountry(country))
      return { taxCode: 'THIRD_COUNTRY', taxRate: '0' };
    if (vendor.vat_id?.trim()) {
      return { taxCode: 'INTRA_COMMUNITY', taxRate: '0' };
    }
  }
  const { defaultRate } = purchaseTaxPolicyForCountry(companyCountry);
  return { taxCode: 'DOMESTIC', taxRate: String(defaultRate) };
}

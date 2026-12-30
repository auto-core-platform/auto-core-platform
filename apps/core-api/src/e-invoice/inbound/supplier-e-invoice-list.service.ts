import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  fetchKeysetListPage,
  LIST_CURSOR_ENDPOINT,
  resolveListLimit,
} from '../../common/list-cursor/index.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ACTIVE_BILL_WHERE } from '../../purchase/purchase-invoice-e-invoice.js';
import { SupplierEInvoiceAccess } from './supplier-e-invoice-access.js';
import { findingsOf } from './supplier-e-invoice-relations.js';
import type {
  SupplierEInvoiceListDto,
  SupplierEInvoiceListItemDto,
  SupplierEInvoiceListQueryDto,
} from './supplier-e-invoice.dto.js';

/** Without `content`: the lines of a file can be large and the list does not show them. */
const LIST_SELECT = {
  id: true,
  status: true,
  filename: true,
  createdAt: true,
  seller_name: true,
  invoice_number: true,
  issue_date: true,
  grand_total: true,
  currency: true,
  legal_entity_id: true,
  findings: true,
} satisfies Prisma.SupplierEInvoiceReceiptSelect;

type ListedReceipt = Prisma.SupplierEInvoiceReceiptGetPayload<{
  select: typeof LIST_SELECT;
}>;

/** Received e-invoices that have no active purchase bill yet, newest first (AUT-4302). */
@Injectable()
export class SupplierEInvoiceListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly access: SupplierEInvoiceAccess,
  ) {}

  async list(
    query: SupplierEInvoiceListQueryDto,
  ): Promise<SupplierEInvoiceListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const companies = (await this.access.authorizedCompanyIds(tenantId)).sort();
    const page = await fetchKeysetListPage(
      {
        endpoint: LIST_CURSOR_ENDPOINT.supplierEInvoices,
        tenantId,
        // The list covers all companies of the caller, not only the active site.
        siteId: '',
        filterHashInput: { companies },
        sortField: 'createdAt',
        sortDirection: 'desc',
        sortConfig: {
          prismaField: 'createdAt',
          valueKind: 'date',
          nullable: false,
        },
        cursor: query.cursor,
        limit: resolveListLimit(query.limit),
        baseWhere: {
          tenant_id: tenantId,
          legal_entity_id: { in: companies },
          status: { not: 'NO_E_INVOICE' },
          purchase_invoices: { none: ACTIVE_BILL_WHERE },
        },
      },
      {
        findMany: (where, orderBy, take) =>
          this.prisma.supplierEInvoiceReceipt.findMany({
            where: { AND: [where, { tenant_id: tenantId }] },
            select: LIST_SELECT,
            orderBy,
            take,
          }),
        mapRow: toListItem,
        readSortValue: (row, prismaField) =>
          row[prismaField as keyof typeof row],
      },
    );
    return { items: page.data, nextCursor: page.meta.nextCursor };
  }
}

const toListItem = (receipt: ListedReceipt): SupplierEInvoiceListItemDto => ({
  id: receipt.id,
  status: receipt.status,
  filename: receipt.filename,
  receivedAt: receipt.createdAt.toISOString(),
  sellerName: receipt.seller_name,
  invoiceNumber: receipt.invoice_number,
  issueDate: receipt.issue_date?.toISOString().slice(0, 10) ?? null,
  grandTotal: receipt.grand_total?.toFixed(2) ?? null,
  currency: receipt.currency,
  legalEntityId: receipt.legal_entity_id,
  findingCodes: findingsOf(receipt).map((finding) => finding.code),
});

import { orderItemsBySnapshot } from './helpers/invoice-item-snapshot-order.js';
import { INVOICE_ITEM_LINE_ORDER } from './helpers/document-line-order.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { InvoiceReadScopeService } from './invoice-read-scope.service.js';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import {
  cappedInvoiceListCount,
  fetchKeysetListPage,
} from '../common/list-cursor/index.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import { invoiceBalanceSelect } from '../finance/receivables/invoice-balance.js';
import {
  INVOICE_CURSOR_ENDPOINT,
  buildInvoiceListWhere,
  findInvoiceIdsWithBalance,
  invoiceListNeedsBalance,
  invoiceListFilterContext,
  resolveInvoiceCursorLimit,
  resolveInvoiceCursorSort,
  type InvoiceListQuery,
} from './invoice-list-cursor.js';
import { aggregateInvoices } from './invoice-list-aggregate.js';

/** Cursor list, capped count and totals of the invoice list (ADR-0035). The unpaged list stays in {@link SalesService}. */
@Injectable()
export class InvoiceListService {
  constructor(
    private readonly scopeContext: ScopeContextSnapshotService,
    private readonly readScope: InvoiceReadScopeService,
  ) {}

  /** Invoices of the caller's sites (ADR-0022); the whole tenant only with `invoice.read.all_sites`. */
  private async withAuthorizedSites(
    where: Prisma.InvoiceWhereInput,
  ): Promise<Prisma.InvoiceWhereInput> {
    return { AND: [where, await this.readScope.siteWhere()] };
  }

  findAllWithCursor(query: InvoiceListQuery, scopeContextHeader?: string) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'SalesController.findAll', scope: 'tenant' },
      async ({ tx, tenantId, siteId, scopeContextDigest }) => {
        const balanceIds = invoiceListNeedsBalance(query)
          ? await findInvoiceIdsWithBalance(tx, tenantId)
          : [];
        const baseWhere = await this.withAuthorizedSites(
          buildInvoiceListWhere(tenantId, query, new Date(), balanceIds),
        );
        const { field, direction, config } = resolveInvoiceCursorSort(
          query.sortField,
          query.sortDirection,
        );
        return fetchKeysetListPage(
          {
            endpoint: INVOICE_CURSOR_ENDPOINT,
            tenantId,
            siteId,
            scopeContextDigest,
            filterHashInput: invoiceListFilterContext(query),
            sortField: field,
            sortDirection: direction,
            sortConfig: config,
            cursor: query.cursor,
            limit: resolveInvoiceCursorLimit(query.limit),
            baseWhere,
          },
          {
            findMany: (where, orderBy, take) => {
              const { credit_notes, payments, write_offs } =
                invoiceBalanceSelect(tenantId);
              return tx.invoice.findMany({
                where,
                include: {
                  customer: true,
                  items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
                  vehicle: true,
                  site: { select: { name: true } },
                  sales_order: {
                    select: { order_number: true, invoice_only: true },
                  },
                  workshop_order: { select: { order_number: true } },
                  credit_notes,
                  payments,
                  write_offs,
                },
                orderBy,
                take,
              });
            },
            mapRow: (invoice) =>
              omitInvoiceSnapshot(orderItemsBySnapshot(invoice)),
            readSortValue: (invoice, prismaField) =>
              invoice[prismaField as keyof typeof invoice],
          },
        );
      },
    );
  }

  cappedListCount(query: InvoiceListQuery, scopeContextHeader?: string) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'SalesController.cappedCount', scope: 'tenant' },
      async ({ tx, tenantId }) =>
        cappedInvoiceListCount(
          tx,
          await this.withAuthorizedSites(
            buildInvoiceListWhere(
              tenantId,
              query,
              new Date(),
              invoiceListNeedsBalance(query)
                ? await findInvoiceIdsWithBalance(tx, tenantId)
                : [],
            ),
          ),
        ),
    );
  }

  /** Count, sums and status groups over every match of the list filter, not one page of it (AUT-2850). */
  aggregate(query: InvoiceListQuery, scopeContextHeader?: string) {
    return this.scopeContext.read(
      scopeContextHeader,
      { id: 'SalesController.aggregate', scope: 'tenant' },
      async ({ tx, tenantId }) => {
        const balanceIds = invoiceListNeedsBalance(query)
          ? await findInvoiceIdsWithBalance(tx, tenantId)
          : [];
        return aggregateInvoices(
          await tx.invoice.findMany({
            where: await this.withAuthorizedSites(
              buildInvoiceListWhere(tenantId, query, new Date(), balanceIds),
            ),
            select: { status: true, ...invoiceBalanceSelect(tenantId) },
          }),
        );
      },
    );
  }
}

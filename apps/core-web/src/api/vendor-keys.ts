import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import type { CursorListQueryParams } from './cursor-list'
import { purchaseInvoiceKeys } from './usePurchaseInvoices'

export const vendorKeys = {
    all: ['vendors'] as const,
    lists: () => [...vendorKeys.all, 'list'] as const,
    list: (queryParams?: DataTableQueryParams, includeInactive = false) =>
        [...vendorKeys.lists(), queryParams, { includeInactive }] as const,
    /** Cursor chain, separate from the offset list so a page refresh never restarts the other mode. */
    cursorLists: () => [...vendorKeys.all, 'cursor'] as const,
    cursorList: (params: CursorListQueryParams) => [...vendorKeys.cursorLists(), params] as const,
    cappedCount: (filters: CursorListQueryParams) => [...vendorKeys.all, 'capped-count', filters] as const,
    detail: (id: string) => [...vendorKeys.all, 'detail', id] as const,
    /**
     * Supplier balances and bill history live under the purchase-bill prefix: every bill create, post, pay,
     * cancel or delete already invalidates it, so the balances refetch without a startup-bundle import (AUT-1841).
     */
    payables: (vendorId: string) => [...purchaseInvoiceKeys.all, 'vendor-payables', vendorId] as const,
    payablesByVendor: () => [...purchaseInvoiceKeys.all, 'vendor-payables-by-vendor'] as const,
    invoices: (vendorId: string, params: { page: number; pageSize: number; openOnly: boolean }) =>
        [...purchaseInvoiceKeys.all, 'vendor-invoices', vendorId, params] as const,
    duplicates: (name: string, email: string) => [...vendorKeys.all, 'duplicates', name, email] as const,
    /** Every supplier's article links: a goods receipt writes them without naming the supplier. */
    allArticles: () => [...vendorKeys.all, 'articles'] as const,
    articles: (vendorId: string) => [...vendorKeys.allArticles(), vendorId] as const,
    openOrders: (vendorId: string, page: number, siteId: string | null, scope: 'open' | 'all') =>
        [...vendorKeys.all, 'open-orders', vendorId, page, siteId, scope] as const,
    bankHistory: (vendorId: string) => [...vendorKeys.all, 'bank-history', vendorId] as const,
}

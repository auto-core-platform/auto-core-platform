import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  NOT_REVERSED_WHERE,
  openAmount,
} from '../purchase/purchase-invoice-payment.helpers.js';

import Decimal = Prisma.Decimal;

export const VENDOR_INVOICE_PAGE_SIZE_MAX = 100;
const DEFAULT_PAGE_SIZE = 10;

type PayableInput = {
  vendor_id: string;
  status: string;
  due_date: Date;
  total_amount: Prisma.Decimal.Value;
  payments: readonly {
    amount: Prisma.Decimal.Value;
    discount_amount: Prisma.Decimal.Value;
    cancelled_at?: Date | null;
  }[];
};

/** Start of today's Vienna calendar day as a date stamp: a bill is overdue when it fell due before that day (ADR-0045). */
export function startOfViennaDay(now: Date): Date {
  return new Date(`${calendarDateInTimeZone(now)}T00:00:00.000Z`);
}

/** Only posted bills are payable; a legacy PAID bill without payment rows is not open. */
export function payableOpenAmount(row: PayableInput): Decimal {
  return row.status === 'POSTED'
    ? openAmount(row.total_amount, row.payments)
    : new Decimal(0);
}

export function isOverdue(row: PayableInput, now: Date): boolean {
  return (
    payableOpenAmount(row).gt(0) &&
    row.due_date.getTime() < startOfViennaDay(now).getTime()
  );
}

type Totals = {
  open: Decimal;
  overdue: Decimal;
  openCount: number;
  overdueCount: number;
};

/** Sums the open and overdue amounts per vendor over the given bills. */
export function sumPayablesByVendor(
  rows: readonly PayableInput[],
  now: Date,
): Map<string, Totals> {
  const byVendor = new Map<string, Totals>();
  for (const row of rows) {
    const open = payableOpenAmount(row);
    if (open.lte(0)) continue;
    const totals = byVendor.get(row.vendor_id) ?? {
      open: new Decimal(0),
      overdue: new Decimal(0),
      openCount: 0,
      overdueCount: 0,
    };
    totals.open = totals.open.plus(open);
    totals.openCount += 1;
    if (isOverdue(row, now)) {
      totals.overdue = totals.overdue.plus(open);
      totals.overdueCount += 1;
    }
    byVendor.set(row.vendor_id, totals);
  }
  return byVendor;
}

function toPayables(totals: Totals | undefined) {
  return {
    open_amount: (totals?.open ?? new Decimal(0)).toFixed(2),
    overdue_amount: (totals?.overdue ?? new Decimal(0)).toFixed(2),
    open_count: totals?.openCount ?? 0,
    overdue_count: totals?.overdueCount ?? 0,
  };
}

@Injectable()
export class VendorPayablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Tenant id of the request, after proving the vendor belongs to that tenant. */
  private async tenantIdOfVendor(vendorId: string): Promise<string> {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(`Vendor ${vendorId} not found`);
    return tenantId;
  }

  private postedBills(tenantId: string, vendorId?: string) {
    return this.prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: tenantId,
        status: 'POSTED',
        ...NOT_REVERSED_WHERE,
        ...(vendorId ? { vendor_id: vendorId } : {}),
      },
      select: {
        vendor_id: true,
        status: true,
        due_date: true,
        total_amount: true,
        payments: {
          where: { tenant_id: tenantId, cancelled_at: null },
          select: { amount: true, discount_amount: true, cancelled_at: true },
        },
      },
    });
  }

  /** Open and overdue amount of one supplier over all of its posted bills. */
  async forVendor(vendorId: string, now = new Date()) {
    const tenantId = await this.tenantIdOfVendor(vendorId);
    const rows = await this.postedBills(tenantId, vendorId);
    return toPayables(sumPayablesByVendor(rows, now).get(vendorId));
  }

  /** One row per supplier that has an open amount, for the supplier list columns. */
  async byVendor(now = new Date()) {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.postedBills(tenantId);
    return [...sumPayablesByVendor(rows, now)].map(([vendor_id, totals]) => ({
      vendor_id,
      ...toPayables(totals),
    }));
  }

  /** Paged bill history of one supplier; `openOnly` keeps the posted bills with an open amount. */
  async listInvoices(
    vendorId: string,
    query: { page?: number; pageSize?: number; openOnly?: boolean },
    now = new Date(),
  ) {
    const tenantId = await this.tenantIdOfVendor(vendorId);
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(
      VENDOR_INVOICE_PAGE_SIZE_MAX,
      Math.max(1, query.pageSize ?? DEFAULT_PAGE_SIZE),
    );
    const where: Prisma.PurchaseInvoiceWhereInput = {
      tenant_id: tenantId,
      vendor_id: vendorId,
      ...(query.openOnly ? { status: 'POSTED', ...NOT_REVERSED_WHERE } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.purchaseInvoice.findMany({
        where,
        orderBy: [{ due_date: query.openOnly ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          vendor_id: true,
          invoice_number: true,
          vendor_invoice_number: true,
          status: true,
          invoice_date: true,
          due_date: true,
          total_amount: true,
          reverses_invoice_id: true,
          reversals: ACTIVE_REVERSALS_INCLUDE,
          payments: {
            where: { tenant_id: tenantId, cancelled_at: null },
            select: { amount: true, discount_amount: true, cancelled_at: true },
          },
        },
      }),
      this.prisma.purchaseInvoice.count({ where }),
    ]);
    return {
      data: rows.map((row) => {
        // A reversed bill and its counter-entry are settled: nothing open, never overdue (AUT-2878).
        const settled =
          Boolean(row.reverses_invoice_id) || row.reversals.length > 0;
        return {
          id: row.id,
          invoice_number: row.invoice_number,
          vendor_invoice_number: row.vendor_invoice_number,
          status: row.status,
          invoice_date: row.invoice_date,
          due_date: row.due_date,
          total_amount: new Decimal(row.total_amount).toFixed(2),
          open_amount: settled ? '0.00' : payableOpenAmount(row).toFixed(2),
          is_overdue: !settled && isOverdue(row, now),
        };
      }),
      meta: { total, page, pageSize, pageCount: Math.ceil(total / pageSize) },
    };
  }
}

import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
} from './invoice-balance.js';

/**
 * Open customer credit (paid beyond gross minus finalized credit notes) of one customer, limited to the
 * given sites and the tenant. Three narrow aggregate reads (payments and credit notes grouped per invoice,
 * then only the gross of invoices that have either); the balance formula is the shared `computeInvoiceBalance`.
 */
export async function sumCustomerCredit(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
  siteIds: readonly string[],
): Promise<string> {
  if (siteIds.length === 0) return '0.00';
  // AUT-2925: money received without an invoice is credit too.
  const advances = await prisma.customerAdvance.aggregate({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      site_id: { in: [...siteIds] },
      reversed_at: null,
    },
    _sum: { remaining_amount: true },
  });
  const unassigned = new Prisma.Decimal(advances._sum.remaining_amount ?? 0);
  const invoiceScope: Prisma.InvoiceWhereInput = {
    tenant_id: tenantId,
    customer_id: customerId,
    site_id: { in: [...siteIds] },
    status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
  };
  const [paid, credited, writtenOff] = await Promise.all([
    prisma.payment.groupBy({
      by: ['invoice_id'],
      where: {
        tenant_id: tenantId,
        status: {
          in: [PaymentStatus.SETTLED, PaymentStatus.SETTLED_EXTERNAL],
        },
        invoice: invoiceScope,
      },
      _sum: { amount: true },
    }),
    prisma.creditNote.groupBy({
      by: ['original_invoice_id'],
      where: {
        tenant_id: tenantId,
        status: CreditNoteStatus.FINALIZED,
        original_invoice: invoiceScope,
      },
      _sum: { total_gross: true },
    }),
    prisma.invoiceWriteOff.groupBy({
      by: ['invoice_id'],
      where: {
        tenant_id: tenantId,
        reversed_on: null,
        invoice: invoiceScope,
      },
      _sum: { amount: true },
    }),
  ]);
  const writtenOffBy = new Map(
    writtenOff.map((row) => [row.invoice_id, row._sum.amount]),
  );
  const paidBy = new Map(paid.map((row) => [row.invoice_id, row._sum.amount]));
  const creditedBy = new Map(
    credited.map((row) => [row.original_invoice_id, row._sum.total_gross]),
  );
  const ids = [...new Set([...paidBy.keys(), ...creditedBy.keys()])];
  if (ids.length === 0) return unassigned.toFixed(2);
  const invoices = await prisma.invoice.findMany({
    where: { ...invoiceScope, id: { in: ids } },
    select: { id: true, total_gross: true },
  });
  return invoices
    .reduce((sum, invoice) => {
      const balance = computeInvoiceBalance({
        total_gross: invoice.total_gross,
        credit_notes: [
          {
            status: CreditNoteStatus.FINALIZED,
            total_gross: creditedBy.get(invoice.id) ?? 0,
          },
        ],
        payments: [
          {
            status: PaymentStatus.SETTLED,
            amount: paidBy.get(invoice.id) ?? 0,
          },
        ],
        write_offs: [{ amount: writtenOffBy.get(invoice.id) ?? 0 }],
      });
      return sum.plus(computeInvoiceCredit(balance));
    }, unassigned)
    .toFixed(2);
}

import { InvoiceStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  computeInvoiceBalance,
  computeInvoiceCredit,
  invoiceBalanceSelect,
} from './invoice-balance.js';

/** Open customer credit across the customer's receivable invoices, scoped to the tenant. */
export async function sumCustomerCredit(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
): Promise<string> {
  const invoices = await prisma.invoice.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
    },
    select: invoiceBalanceSelect(tenantId),
  });
  return invoices
    .reduce(
      (sum, invoice) =>
        sum.plus(computeInvoiceCredit(computeInvoiceBalance(invoice))),
      new Prisma.Decimal(0),
    )
    .toFixed(2);
}

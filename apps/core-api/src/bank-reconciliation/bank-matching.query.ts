import { BANK_RECONCILIATION_ROLES } from './bank-access.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { computeInvoiceBalance } from '../finance/receivables/invoice-balance.js';
import { memberRoleWhere } from '../permissions/member-roles.js';

type Access = {
  tenantId: string;
  userId: string;
  siteIds: string[];
  legalEntityIds: string[];
};
type Database = Prisma.TransactionClient;

/** Open invoice statuses a bank transfer can settle (ADR-0040 amendment, AUT-1078). */
export const BANK_OPEN_INVOICE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.FINALIZED,
];

const SETTLED = [PaymentStatus.SETTLED, PaymentStatus.SETTLED_EXTERNAL];
const PENDING = [PaymentStatus.PENDING, PaymentStatus.UNKNOWN];

export async function loadBankAccess(
  db: Database,
  context: TenantContextService,
  tenantId: string,
): Promise<Access> {
  const auth = context.getAuthenticatedUser();
  const member = await db.tenantMember.findFirst({
    where: {
      tenant_id: tenantId,
      is_active: true,
      // AUT-4919: a custom role that opens the operation has no role name to match.
      ...(TenantContextStorage.isGrantedByCustomRole()
        ? {}
        : memberRoleWhere(BANK_RECONCILIATION_ROLES)),
      user: { firebaseUid: auth?.userId ?? '' },
    },
    select: { user_id: true },
  });
  if (!member)
    throw new ForbiddenException('Bank reconciliation access is required.');

  const sites = await db.siteMembership.findMany({
    where: {
      tenant_id: tenantId,
      user_id: member.user_id,
      is_active: true,
      tenantMember: { tenant_id: tenantId, is_active: true },
      site: { tenant_id: tenantId, is_active: true },
    },
    select: {
      site_id: true,
      site: { select: { legal_entity_id: true } },
    },
  });
  const siteIds = [...new Set(sites.map(({ site_id }) => site_id))];
  const legalEntityIds = [
    ...new Set(
      sites
        .map(({ site }) => site?.legal_entity_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  return {
    tenantId,
    userId: member.user_id,
    siteIds,
    legalEntityIds,
  };
}

export async function loadBankTransaction(
  db: Database,
  tenantId: string,
  id: string,
  legalEntityIds?: readonly string[],
) {
  const transfer = await db.bankTransaction.findFirst({
    where: {
      tenant_id: tenantId,
      id,
      ...(legalEntityIds
        ? { legal_entity_id: { in: [...legalEntityIds] } }
        : {}),
    },
  });
  if (!transfer) throw new NotFoundException();
  return transfer;
}

/** What decides which invoices are read; callers with a whole transfer pass that. */
type InvoiceScope = {
  access: Pick<Access, 'tenantId' | 'siteIds'>;
  transfer: Pick<BankTransaction, 'legal_entity_id'>;
};

export function loadBankInvoices(
  db: Database,
  scope: InvoiceScope,
  lookup:
    | { ids: string[] }
    | {
        afterId: string | undefined;
        pageSize: number;
        filter?: Prisma.InvoiceWhereInput;
      },
) {
  const { access, transfer } = scope;
  const ownership = {
    tenant_id: access.tenantId,
    legal_entity_id: transfer.legal_entity_id,
    site_id: { in: access.siteIds },
  };
  const selection =
    'ids' in lookup
      ? { id: { in: lookup.ids } }
      : {
          id: lookup.afterId ? { gt: lookup.afterId } : undefined,
          status: { in: BANK_OPEN_INVOICE_STATUSES },
          total_gross: { gt: 0 },
          payments: { none: { ...ownership, status: { in: PENDING } } },
          AND: lookup.filter ? [lookup.filter] : undefined,
        };
  return db.invoice.findMany({
    orderBy: { id: 'asc' },
    take: 'pageSize' in lookup ? lookup.pageSize : undefined,
    where: {
      ...ownership,
      currency: 'EUR',
      ...selection,
    },
    select: {
      id: true,
      status: true,
      site_id: true,
      customer_id: true,
      invoice_number: true,
      total_gross: true,
      date: true,
      due_date: true,
      updatedAt: true,
      vehicle: { select: { plate: true } },
      workshop_order: { select: { order_number: true } },
      sales_order: { select: { order_number: true } },
      vehicle_sale: {
        select: {
          financing: {
            select: { kind: true, bank_name: true, contract_number: true },
          },
        },
      },
      credit_notes: {
        where: { ...ownership, status: CreditNoteStatus.FINALIZED },
        orderBy: { id: 'asc' },
        select: { id: true, total_gross: true, finalized_at: true },
      },
      payments: {
        where: { ...ownership, status: { in: [...SETTLED, ...PENDING] } },
        orderBy: { id: 'asc' },
        select: { id: true, status: true, amount: true },
      },
      write_offs: {
        where: { ...ownership, reversed_on: null },
        select: { payment_id: true, amount: true, reversed_on: true },
      },
    },
  });
}

export type BankInvoice = Awaited<ReturnType<typeof loadBankInvoices>>[number];

function toBalanceInput(invoice: BankInvoice) {
  return {
    total_gross: invoice.total_gross,
    payments: invoice.payments,
    write_offs: invoice.write_offs,
    credit_notes: invoice.credit_notes.map(({ total_gross }) => ({
      status: CreditNoteStatus.FINALIZED,
      total_gross,
    })),
  };
}

export function outstanding(invoice: BankInvoice, excludePayment?: string) {
  return computeInvoiceBalance(toBalanceInput(invoice), {
    excludePaymentId: excludePayment,
  }).outstanding;
}

export function hasPendingSettlement(invoice: BankInvoice): boolean {
  return computeInvoiceBalance(toBalanceInput(invoice)).pending.gt(0);
}

/** Plate and order number as they stand on the invoice. */
export function invoiceDocumentRefs(invoice: BankInvoice) {
  return {
    plate: invoice.vehicle?.plate,
    orderNumber:
      invoice.workshop_order?.order_number ?? invoice.sales_order?.order_number,
  };
}

/** Invoice date and due date as Europe/Vienna calendar days (`YYYY-MM-DD`). */
export function invoiceDays(invoiceDate: Date, dueDate: Date) {
  return {
    invoiceDate: calendarDateInTimeZone(invoiceDate),
    dueDate: calendarDateInTimeZone(dueDate),
  };
}

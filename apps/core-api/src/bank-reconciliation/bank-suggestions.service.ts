import { Injectable } from '@nestjs/common';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  type BankTransaction,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { loadWriteOffLimitFormatter } from '../finance/write-off/write-off-limits.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { loadLegacyOpenItemHints } from './bank-legacy-filing.js';
import { scoreBankMatch } from './bank-match-score.js';
import type { BankSuggestionsDto } from './bank-matching.dto.js';
import {
  loadBankAccess,
  loadBankInvoices,
  loadBankTransaction,
  invoiceDays,
  invoiceDocumentRefs,
  outstanding,
  type BankInvoice,
} from './bank-matching.query.js';
import { loadReferencedInvoices } from './bank-referenced-invoices.js';
import { isAllocatableCredit } from './bank-outstanding.js';
import { BankPayableService, isSupplierDebit } from './bank-payable.service.js';
import { limitSuggestions } from './bank-suggestion-limit.js';
import { loadRecordedTransfers } from './bank-recorded-transfers.js';
import { loadShortReferences } from './bank-short-reference.js';

const CANDIDATE_PAGE_SIZE = 200;

export function settledTransferPayments(
  db: Prisma.TransactionClient,
  transfer: BankTransaction,
) {
  return db.payment.findMany({
    where: {
      tenant_id: transfer.tenant_id,
      legal_entity_id: transfer.legal_entity_id,
      bank_transaction_id: transfer.id,
      method: PaymentMethod.BANK_TRANSFER,
      status: PaymentStatus.SETTLED,
    },
    orderBy: { id: 'asc' },
  });
}

export function unallocatedAmount(
  transfer: BankTransaction,
  payments: readonly { amount: Prisma.Decimal }[],
) {
  return payments.reduce(
    (remaining, payment) => remaining.minus(payment.amount),
    transfer.amount,
  );
}

/** The transfer and its unallocated remainder, or null when nothing can be allocated. */
export async function loadAllocatableTransfer(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  id: string,
) {
  const tenantId = await tenantContext.getTenantId();
  const access = await loadBankAccess(prisma, tenantContext, tenantId);
  const transfer = await loadBankTransaction(
    prisma,
    tenantId,
    id,
    access.legalEntityIds,
  );
  if (transfer.status === 'IGNORED' || !isAllocatableCredit(transfer))
    return null;
  const available = unallocatedAmount(
    transfer,
    await settledTransferPayments(prisma, transfer),
  );
  return available.gt(0) ? { access, transfer, available } : null;
}

/** The debit (outgoing transfer) behind the id when it can still be matched to an incoming bill, else null. */
export async function loadOpenDebit(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  id: string,
) {
  const tenantId = await tenantContext.getTenantId();
  const access = await loadBankAccess(prisma, tenantContext, tenantId);
  const transfer = await loadBankTransaction(
    prisma,
    tenantId,
    id,
    access.legalEntityIds,
  );
  return isSupplierDebit(transfer) && transfer.status !== 'MATCHED'
    ? transfer
    : null;
}

export async function loadCustomerNames(
  db: Prisma.TransactionClient,
  tenantId: string,
  customerIds: readonly string[],
) {
  if (!customerIds.length) return new Map<string, string>();
  const customers = await db.customer.findMany({
    where: { tenant_id: tenantId, id: { in: [...new Set(customerIds)] } },
    select: { id: true, company_name: true, first_name: true, last_name: true },
  });
  return new Map(
    customers.map((customer) => [
      customer.id,
      customer.company_name ||
        [customer.first_name, customer.last_name].filter(Boolean).join(' '),
    ]),
  );
}

export async function invoiceMatchEvidence(
  db: Prisma.TransactionClient,
  scope: {
    transfer: BankTransaction;
    siteIds: string[];
    availableAmount: Prisma.Decimal;
  },
  invoices: readonly BankInvoice[],
) {
  const { transfer, siteIds } = scope;
  const customerIds = invoices.map(({ customer_id }) => customer_id);
  const names = await loadCustomerNames(db, transfer.tenant_id, customerIds);
  const priorCustomers = await loadPriorRemitters(db, {
    transfer,
    siteIds,
    customerIds,
  });
  const shortReference = await loadShortReferences(
    db,
    {
      transfer,
      access: {
        tenantId: transfer.tenant_id,
        userId: '',
        siteIds,
        legalEntityIds: transfer.legal_entity_id
          ? [transfer.legal_entity_id]
          : [],
      },
    },
    [transfer],
  );

  return new Map(
    invoices.map((invoice) => [
      invoice.id,
      scoreBankMatch(
        { ...transfer, availableAmount: scope.availableAmount },
        {
          number: invoice.invoice_number ?? '',
          name: names.get(invoice.customer_id) ?? '',
          outstanding: outstanding(invoice),
          contractNumber: invoice.vehicle_sale?.financing?.contract_number,
          shortReference: shortReference(
            transfer.reference_text,
            invoice.invoice_number ?? '',
          ),
          ...invoiceDocumentRefs(invoice),
        },
        priorCustomers.has(invoice.customer_id),
      ),
    ]),
  );
}

async function loadPriorRemitters(
  db: Prisma.TransactionClient,
  scope: {
    transfer: BankTransaction;
    siteIds: string[];
    customerIds: string[];
  },
) {
  const { transfer, siteIds, customerIds } = scope;
  if (!transfer.remitter_iban_fingerprint) return new Set<string>();
  const ownership = {
    tenant_id: transfer.tenant_id,
    legal_entity_id: transfer.legal_entity_id,
  };
  const priorPayments = await db.payment.findMany({
    where: {
      ...ownership,
      site_id: { in: siteIds },
      method: PaymentMethod.BANK_TRANSFER,
      status: PaymentStatus.SETTLED,
      invoice: {
        ...ownership,
        site_id: { in: siteIds },
        customer_id: { in: customerIds },
      },
      bank_transaction: {
        ...ownership,
        id: { not: transfer.id },
        remitter_iban_fingerprint: transfer.remitter_iban_fingerprint,
      },
    },
    select: { invoice: { select: { customer_id: true } } },
  });
  return new Set(priorPayments.map(({ invoice }) => invoice.customer_id));
}

@Injectable()
export class BankSuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly payables: BankPayableService,
    private readonly permissions: PermissionResolver,
  ) {}

  async list(id: string): Promise<BankSuggestionsDto> {
    const debit = await loadOpenDebit(this.prisma, this.tenantContext, id);
    if (debit) {
      return {
        data: await this.payables.suggest(this.prisma, debit),
        referencedInvoices: [],
        recordedTransfers: [],
        legacyOpenItems: [],
      };
    }
    const allocatable = await loadAllocatableTransfer(
      this.prisma,
      this.tenantContext,
      id,
    );
    if (!allocatable)
      return {
        data: [],
        referencedInvoices: [],
        recordedTransfers: [],
        legacyOpenItems: [],
      };
    const { access, transfer, available } = allocatable;

    const writeOffLimits = await loadWriteOffLimitFormatter(
      this.prisma,
      transfer.tenant_id,
    );
    const evidenceScope = {
      transfer,
      siteIds: access.siteIds,
      availableAmount: available,
    };
    let afterId: string | undefined;
    let best: Awaited<ReturnType<typeof this.rankPage>> = [];
    do {
      const invoices = await loadBankInvoices(
        this.prisma,
        { transfer, access },
        {
          afterId,
          pageSize: CANDIDATE_PAGE_SIZE,
        },
      );
      if (!invoices.length) break;
      const page = await this.rankPage(invoices, evidenceScope, writeOffLimits);
      best = limitSuggestions([...best, ...page]);
      afterId =
        invoices.length === CANDIDATE_PAGE_SIZE
          ? invoices.at(-1)?.id
          : undefined;
    } while (afterId);

    const referencedInvoices = await loadReferencedInvoices(this.prisma, {
      transfer,
      siteIds: access.siteIds,
    });
    // Only a statement line that is still whole can take over a recorded transfer of its full amount.
    const whole = available.eq(transfer.amount);
    const recordedTransfers = whole
      ? await loadRecordedTransfers(this.prisma, {
          transfer,
          siteIds: access.siteIds,
        })
      : [];
    const data = await this.withCustomerNames(transfer.tenant_id, best);
    const legacyOpenItems = await this.legacyHints(transfer, whole);
    return { data, referencedInvoices, recordedTransfers, legacyOpenItems };
  }

  private async withCustomerNames(
    tenantId: string,
    ranked: Awaited<ReturnType<typeof this.rankPage>>,
  ): Promise<BankSuggestionsDto['data']> {
    const names = await loadCustomerNames(
      this.prisma,
      tenantId,
      ranked.map(({ suggestion }) => suggestion.customerId),
    );
    return ranked.map(({ suggestion: { customerId, ...suggestion } }) => ({
      ...suggestion,
      customerName: names.get(customerId) ?? '',
    }));
  }

  /** Only for a still untouched credit and a caller who may read the previous system's open items. */
  private async legacyHints(transfer: BankTransaction, whole: boolean) {
    if (!whole || transfer.status !== 'UNMATCHED') return [];
    const allowed = await callerHoldsPermission(
      this.tenantContext,
      this.permissions,
      'legacy_open_item.read',
    );
    return allowed ? loadLegacyOpenItemHints(this.prisma, transfer) : [];
  }

  private async rankPage(
    invoices: BankInvoice[],
    scope: Parameters<typeof invoiceMatchEvidence>[1],
    writeOffLimits: Awaited<ReturnType<typeof loadWriteOffLimitFormatter>>,
  ) {
    const evidence = await invoiceMatchEvidence(this.prisma, scope, invoices);
    const available = scope.availableAmount;
    return invoices.flatMap((invoice) => {
      const balance = outstanding(invoice);
      const match = evidence.get(invoice.id);
      if (!balance.gt(0) || !match?.score) return [];
      const applied = Prisma.Decimal.min(available, balance);
      return [
        {
          dueDate: invoice.due_date,
          suggestion: {
            customerId: invoice.customer_id,
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoice_number ?? '',
            ...invoiceDays(invoice.date, invoice.due_date),
            outstandingAmount: balance.toFixed(2),
            suggestedAmount: applied.toFixed(2),
            remainingInvoiceAmount: balance.minus(applied).toFixed(2),
            unallocatedTransferAmount: available.minus(applied).toFixed(2),
            writeOffLimits: writeOffLimits(invoice.total_gross),
            ...match,
          },
        },
      ];
    });
  }
}

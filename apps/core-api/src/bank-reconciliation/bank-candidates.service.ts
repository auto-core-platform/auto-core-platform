import { escapeLike } from '../common/utils/like-escape.util.js';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { loadWriteOffLimitFormatter } from '../finance/write-off/write-off-limits.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parseSearchAmount } from './bank-transaction-search.js';
import type { BankCandidatesDto } from './bank-matching.dto.js';
import {
  invoiceDays,
  loadBankInvoices,
  outstanding,
  type BankInvoice,
} from './bank-matching.query.js';
import { BankPayableService } from './bank-payable.service.js';
import {
  loadAllocatableTransfer,
  loadCustomerNames,
  loadOpenDebit,
} from './bank-suggestions.service.js';

const CANDIDATE_LIMIT = 20;
const SCAN_PAGE_SIZE = 200;
const MAX_SCAN_PAGES = 10;

/** Text search is pushed to the database; amount search compares computed balances in memory. */
export function candidateSearch(raw: string) {
  const q = raw.trim();
  const parsed = parseSearchAmount(q);
  if (parsed !== null) {
    const amount = new Prisma.Decimal(parsed);
    return {
      filter: undefined,
      matches: (invoice: BankInvoice) =>
        outstanding(invoice).equals(amount) ||
        invoice.total_gross.equals(amount) ||
        (invoice.invoice_number ?? '').includes(q),
    };
  }
  const words = q.split(/\s+/).filter(Boolean);
  return {
    filter: {
      AND: words.map((word) => {
        const contains = {
          contains: escapeLike(word),
          mode: Prisma.QueryMode.insensitive,
        };
        return {
          OR: [
            { invoice_number: contains },
            {
              customer: {
                OR: [
                  { company_name: contains },
                  { first_name: contains },
                  { last_name: contains },
                ],
              },
            },
          ],
        };
      }),
    } satisfies Prisma.InvoiceWhereInput,
    matches: () => true,
  };
}

@Injectable()
export class BankCandidatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly payables: BankPayableService,
  ) {}

  async search(id: string, query: string): Promise<BankCandidatesDto> {
    if (!query.trim()) return { data: [] };
    const debit = await loadOpenDebit(this.prisma, this.tenantContext, id);
    if (debit) return this.payables.search(this.prisma, debit, query);
    const allocatable = await loadAllocatableTransfer(
      this.prisma,
      this.tenantContext,
      id,
    );
    if (!allocatable) return { data: [] };
    const { access, transfer, available } = allocatable;

    const { filter, matches } = candidateSearch(query);
    const found: BankInvoice[] = [];
    let afterId: string | undefined;
    for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
      const invoices = await loadBankInvoices(
        this.prisma,
        { transfer, access },
        { afterId, pageSize: SCAN_PAGE_SIZE, filter },
      );
      found.push(
        ...invoices.filter(
          (invoice) => outstanding(invoice).gt(0) && matches(invoice),
        ),
      );
      if (found.length >= CANDIDATE_LIMIT || invoices.length < SCAN_PAGE_SIZE)
        break;
      afterId = invoices.at(-1)?.id;
    }

    const hits = found.slice(0, CANDIDATE_LIMIT);
    const names = await loadCustomerNames(
      this.prisma,
      transfer.tenant_id,
      hits.map(({ customer_id }) => customer_id),
    );
    const writeOffLimits = await loadWriteOffLimitFormatter(
      this.prisma,
      transfer.tenant_id,
    );
    return {
      data: hits.map((invoice) => {
        const balance = outstanding(invoice);
        return {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number ?? '',
          customerName: names.get(invoice.customer_id) ?? '',
          ...invoiceDays(invoice.date, invoice.due_date),
          outstandingAmount: balance.toFixed(2),
          suggestedAmount: Prisma.Decimal.min(available, balance).toFixed(2),
          writeOffLimits: writeOffLimits(invoice.total_gross),
        };
      }),
    };
  }
}

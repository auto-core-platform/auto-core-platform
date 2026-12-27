import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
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

/** "2026/0035" is also looked up as "2026-0035". */
function numberSpellings(word: string): string[] {
  const separated = /^\p{L}*[-/.]?\d+(?:[-/.]\d+)+$/u.test(word);
  return separated ? [...new Set([word, word.replace(/[/.]/gu, '-')])] : [word];
}

const containing = (value: string) => ({
  contains: escapeLike(value),
  mode: Prisma.QueryMode.insensitive,
});

/** One word of the query: invoice number, order number or customer name. */
function wordWhere(word: string, tenantId: string): Prisma.InvoiceWhereInput {
  const name = containing(word);
  return {
    OR: [
      ...numberSpellings(word).flatMap((spelling) => {
        const number = containing(spelling);
        const order = { tenant_id: tenantId, order_number: number };
        return [
          { invoice_number: number },
          { workshop_order: { is: order } },
          // AUT-3333: not the hidden order of a free invoice.
          { sales_order: { is: { ...order, invoice_only: false } } },
        ];
      }),
      {
        customer: {
          OR: [
            { company_name: name },
            { first_name: name },
            { last_name: name },
          ],
        },
      },
    ],
  };
}

/** The whole query as a licence plate, so "W 123 UA" works too. */
function plateWhere(
  q: string,
  tenantId: string,
): Prisma.InvoiceWhereInput | null {
  const plate = normalizePlate(q);
  if (!plate || plate.length < 3 || !/\d/u.test(plate)) return null;
  return {
    vehicle: {
      is: { tenant_id: tenantId, plate_normalized: containing(plate) },
    },
  };
}

/** Text search is pushed to the database; amount search compares computed balances in memory. */
export function candidateSearch(raw: string, tenantId: string) {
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
  const text = { AND: words.map((word) => wordWhere(word, tenantId)) };
  const plate = plateWhere(q, tenantId);
  const filter: Prisma.InvoiceWhereInput = plate ? { OR: [text, plate] } : text;
  return { filter, matches: () => true };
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

    const { filter, matches } = candidateSearch(query, transfer.tenant_id);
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

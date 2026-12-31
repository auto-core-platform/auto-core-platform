import { Injectable } from '@nestjs/common';
import {
  PaymentMethod,
  PaymentStatus,
  Prisma,
  type BankTransaction,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  bankListWhere,
  bankStatusWhere,
  loadSearchRemainders,
} from './bank-list-where.js';
import {
  assessMatches,
  demoteSharedInvoices,
  type AssessedMatch,
  type MatchCandidate,
} from './bank-match-overview.js';
import { scoreBankMatch } from './bank-match-score.js';
import {
  loadBankAccess,
  invoiceDocumentRefs,
  loadBankInvoices,
  outstanding,
  type BankInvoice,
} from './bank-matching.query.js';
import type { BankMatchOverviewDto } from './bank-matching.dto.js';
import { isAllocatableCredit } from './bank-outstanding.js';
import {
  BankPayableService,
  debitEvidence,
  isSupplierDebit,
} from './bank-payable.service.js';
import { payableOpen } from './bank-payable-match.js';
import { findPaymentsWithRecordedTransfer } from './bank-recorded-transfers.js';
import type { BankTransactionFilterQueryDto } from './bank-reconciliation.dto.js';
import { loadCustomerNames } from './bank-suggestions.service.js';
import { loadShortReferences } from './bank-short-reference.js';

/** Upper bound of open payments rated at once; the newest come first. */
const MAX_ASSESSED = 1000;
const INVOICE_PAGE_SIZE = 200;

type Access = Awaited<ReturnType<typeof loadBankAccess>>;
/** An open payment with what is still to allocate and the invoices that match it. */
type OpenPayment = {
  transfer: BankTransaction;
  available: Prisma.Decimal;
  candidates: MatchCandidate[];
};

@Injectable()
export class BankMatchOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly payables: BankPayableService,
  ) {}

  async overview(
    query: BankTransactionFilterQueryDto,
  ): Promise<BankMatchOverviewDto> {
    const items = await this.assess(query);
    return {
      data: items.map(({ transfer, available, quality, match }) => ({
        transactionId: transfer.id,
        version: transfer.version,
        quality,
        bookingDate: transfer.booking_date.toISOString().slice(0, 10),
        remitterName: transfer.remitter_name,
        referenceText: transfer.reference_text,
        isCredit: transfer.is_credit,
        amount: available.toFixed(2),
        match: match && {
          invoiceId: match.invoiceId,
          invoiceNumber: match.invoiceNumber,
          customerName: match.customerName,
          outstandingAmount: match.outstandingAmount,
        },
      })),
    };
  }

  /** Ids of the open payments of one quality, for the list filter. */
  async idsOf(
    query: BankTransactionFilterQueryDto & { match?: string },
  ): Promise<string[]> {
    const items = await this.assess(query);
    return items
      .filter(({ quality }) => quality === query.match)
      .map(({ transfer }) => transfer.id);
  }

  private async assess(
    query: BankTransactionFilterQueryDto,
  ): Promise<(OpenPayment & AssessedMatch)[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const open = bankStatusWhere({}, true);
    const remainders = await loadSearchRemainders(
      this.prisma,
      tenantId,
      query.q,
    );
    const shown = await this.openPayments(
      tenantId,
      {
        ...bankListWhere(
          tenantId,
          query,
          open,
          remainders,
          access.legalEntityIds,
        ),
      },
      MAX_ASSESSED,
    );
    const shownIds = new Set(shown.map(({ transfer }) => transfer.id));
    // A second claimant of an invoice counts even when the filter or the cap hides it.
    const rivals = await this.openPayments(tenantId, {
      AND: [
        open,
        { legal_entity_id: { in: access.legalEntityIds } },
        { id: { notIn: [...shownIds] } },
        {
          OR: [
            { amount: { in: shown.map(({ available }) => available) } },
            { has_open_remainder: true },
          ],
        },
      ],
    });
    const payments = [...shown, ...rivals];
    await this.matchCredits(access, payments);
    await this.matchDebits(tenantId, payments);
    const assessed = await this.rate(access, payments);
    return demoteSharedInvoices(assessed).filter(({ transfer }) =>
      shownIds.has(transfer.id),
    );
  }

  /** A transfer recorded by hand asks for a decision (AUT-2913), also without an open invoice. */
  private async rate(
    access: Access,
    payments: OpenPayment[],
  ): Promise<(OpenPayment & AssessedMatch)[]> {
    const assessed = payments.map((payment) => ({
      ...payment,
      ...assessMatches(payment.candidates),
    }));
    const recorded = await findPaymentsWithRecordedTransfer(this.prisma, {
      tenantId: access.tenantId,
      siteIds: access.siteIds,
      payments: assessed
        .filter(({ transfer }) => isAllocatableCredit(transfer))
        .map(({ transfer, available, match }) => ({
          transfer,
          available,
          invoiceId: match?.invoiceId,
        })),
    });
    return assessed.map((item) =>
      recorded.has(item.transfer.id)
        ? { ...item, quality: 'REVIEW', match: null }
        : item,
    );
  }

  private async openPayments(
    tenantId: string,
    where: Prisma.BankTransactionWhereInput,
    take?: number,
  ): Promise<OpenPayment[]> {
    const transfers = await this.prisma.bankTransaction.findMany({
      where: { ...where, tenant_id: tenantId, is_return_debit: false },
      orderBy: [{ booking_date: 'desc' }, { id: 'asc' }],
      take,
    });
    const settled = await this.prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        bank_transaction_id: { in: transfers.map(({ id }) => id) },
        method: PaymentMethod.BANK_TRANSFER,
        status: PaymentStatus.SETTLED,
      },
      select: { bank_transaction_id: true, amount: true },
    });
    const allocated = new Map<string, Prisma.Decimal>();
    for (const { bank_transaction_id: id, amount } of settled) {
      allocated.set(id!, amount.plus(allocated.get(id!) ?? 0));
    }
    return transfers.map((transfer) => ({
      transfer,
      available: transfer.amount.minus(allocated.get(transfer.id) ?? 0),
      candidates: [],
    }));
  }

  /** Scores every incoming payment against the open invoices of its legal entity, page by page. */
  private async matchCredits(access: Access, payments: OpenPayment[]) {
    const credits = payments.filter(
      ({ transfer, available }) =>
        isAllocatableCredit(transfer) && available.gt(0),
    );
    const known = await this.knownRemitters(access, credits);
    const entityIds = new Set(
      credits.map(({ transfer }) => transfer.legal_entity_id),
    );
    for (const entityId of entityIds) {
      const group = credits.filter(
        ({ transfer }) => transfer.legal_entity_id === entityId,
      );
      const shortReference = await loadShortReferences(
        this.prisma,
        { transfer: group[0].transfer, access },
        group.map(({ transfer }) => transfer),
      );
      let afterId: string | undefined;
      do {
        const invoices = await loadBankInvoices(
          this.prisma,
          { transfer: group[0].transfer, access },
          { afterId, pageSize: INVOICE_PAGE_SIZE },
        );
        await this.scorePage(access.tenantId, group, invoices, {
          known,
          shortReference,
        });
        afterId =
          invoices.length === INVOICE_PAGE_SIZE
            ? invoices.at(-1)?.id
            : undefined;
      } while (afterId);
    }
  }

  private async scorePage(
    tenantId: string,
    payments: OpenPayment[],
    invoices: BankInvoice[],
    evidence: {
      known: ReadonlySet<string>;
      shortReference: Awaited<ReturnType<typeof loadShortReferences>>;
    },
  ) {
    if (!invoices.length) return;
    const names = await loadCustomerNames(
      this.prisma,
      tenantId,
      invoices.map(({ customer_id }) => customer_id),
    );
    for (const invoice of invoices) {
      const balance = outstanding(invoice);
      if (!balance.gt(0)) continue;
      const customerName = names.get(invoice.customer_id) ?? '';
      const candidate = {
        number: invoice.invoice_number ?? '',
        name: customerName,
        outstanding: balance,
        ...invoiceDocumentRefs(invoice),
      };
      for (const { transfer, available, candidates } of payments) {
        const { score, reasons } = scoreBankMatch(
          { ...transfer, availableAmount: available },
          {
            ...candidate,
            shortReference: evidence.shortReference(
              transfer.reference_text,
              candidate.number,
            ),
          },
          evidence.known.has(
            `${transfer.remitter_iban_fingerprint}|${invoice.customer_id}`,
          ),
        );
        if (!score) continue;
        candidates.push({
          invoiceId: invoice.id,
          invoiceNumber: candidate.number,
          customerName,
          outstandingAmount: balance.toFixed(2),
          reasons,
          score,
        });
      }
    }
  }

  /** `fingerprint|customer` of every earlier bank payment from the IBANs in question. */
  private async knownRemitters(access: Access, credits: OpenPayment[]) {
    const fingerprints = credits.flatMap(({ transfer }) =>
      transfer.remitter_iban_fingerprint
        ? [transfer.remitter_iban_fingerprint]
        : [],
    );
    if (!fingerprints.length) return new Set<string>();
    const prior = await this.prisma.payment.findMany({
      where: {
        tenant_id: access.tenantId,
        site_id: { in: access.siteIds },
        method: PaymentMethod.BANK_TRANSFER,
        status: PaymentStatus.SETTLED,
        bank_transaction: {
          tenant_id: access.tenantId,
          remitter_iban_fingerprint: { in: fingerprints },
        },
      },
      select: {
        invoice: { select: { customer_id: true } },
        bank_transaction: { select: { remitter_iban_fingerprint: true } },
      },
    });
    return new Set(
      prior.map(
        ({ invoice, bank_transaction }) =>
          `${bank_transaction!.remitter_iban_fingerprint}|${invoice.customer_id}`,
      ),
    );
  }

  private async matchDebits(tenantId: string, payments: OpenPayment[]) {
    const debits = payments.filter(
      ({ transfer }) =>
        isSupplierDebit(transfer) &&
        transfer.currency === 'EUR' &&
        transfer.amount.gt(0),
    );
    const found = await this.payables.matches(
      this.prisma,
      tenantId,
      debits.map(({ transfer }) => ({
        debit: debitEvidence(transfer),
        legalEntityId: transfer.legal_entity_id,
      })),
    );
    debits.forEach((debit, index) => {
      debit.candidates = found[index].map(({ invoice, match }) => ({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number ?? invoice.vendorInvoiceNumber,
        customerName: invoice.vendorName,
        outstandingAmount: payableOpen(invoice).toFixed(2),
        reasons: match.reasons,
        score: match.score,
      }));
    });
  }
}

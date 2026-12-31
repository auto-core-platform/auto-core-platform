import { Injectable } from '@nestjs/common';
import {
  BankTransactionStatus,
  PaymentMethod,
  PaymentStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BankReturnSuggestionsDto } from './bank-matching.dto.js';
import { loadBankAccess, loadBankTransaction } from './bank-matching.query.js';
import { scoreReturnCandidate } from './bank-return-debit.js';

const SUGGESTION_LIMIT = 3;
const CANDIDATE_LIMIT = 50;

@Injectable()
export class BankReturnSuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** AUT-2912: matched credits of the same amount that a returned direct debit may take back. */
  async list(id: string): Promise<BankReturnSuggestionsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const access = await loadBankAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const debit = await loadBankTransaction(
      this.prisma,
      tenantId,
      id,
      access.legalEntityIds,
    );
    if (
      !debit.is_return_debit ||
      debit.status !== BankTransactionStatus.UNMATCHED
    ) {
      return { data: [] };
    }
    const payments = {
      tenant_id: tenantId,
      method: PaymentMethod.BANK_TRANSFER,
      status: PaymentStatus.SETTLED,
      // Linked manual transfers cannot be taken back by a return (AUT-2913).
      transfer_date: null,
      site_id: { in: access.siteIds },
    };
    const credits = await this.prisma.bankTransaction.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: debit.legal_entity_id,
        is_credit: true,
        status: BankTransactionStatus.MATCHED,
        currency: debit.currency,
        amount: debit.amount,
        booking_date: { lte: debit.booking_date },
        payments: { some: payments },
      },
      orderBy: [{ booking_date: 'desc' }, { id: 'desc' }],
      take: CANDIDATE_LIMIT,
      include: {
        payments: {
          where: payments,
          select: { invoice: { select: { invoice_number: true } } },
        },
      },
    });
    const data = credits
      .map((credit) => {
        const invoiceNumbers = credit.payments.flatMap(({ invoice }) =>
          invoice.invoice_number ? [invoice.invoice_number] : [],
        );
        return {
          transactionId: credit.id,
          bookingDate: credit.booking_date.toISOString().slice(0, 10),
          amount: credit.amount.toFixed(2),
          remitterName: credit.remitter_name,
          invoiceNumbers,
          ...scoreReturnCandidate(debit, credit, invoiceNumbers),
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score || b.bookingDate.localeCompare(a.bookingDate),
      )
      .slice(0, SUGGESTION_LIMIT);
    return { data };
  }
}

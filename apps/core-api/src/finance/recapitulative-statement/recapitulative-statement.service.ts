import { Injectable } from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceTaxCase,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type {
  RecapitulativeStatementDto,
  RecapitulativeStatementQueryDto,
} from './recapitulative-statement.dto.js';
import { recapitulativeRows } from './recapitulative-statement.rows.js';

const EU_TAX_CASES = [InvoiceTaxCase.IC_SUPPLY, InvoiceTaxCase.REVERSE_CHARGE];

/** First day of `fromMonth` up to (excluding) the first day after `toMonth`. */
function monthRange(query: RecapitulativeStatementQueryDto) {
  const [fromYear, fromMonth] = query.fromMonth.split('-').map(Number);
  const [toYear, toMonth] = query.toMonth.split('-').map(Number);
  return {
    gte: new Date(Date.UTC(fromYear, fromMonth - 1, 1)),
    lt: new Date(Date.UTC(toYear, toMonth, 1)),
  };
}

@Injectable()
export class RecapitulativeStatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(
    query: RecapitulativeStatementQueryDto,
  ): Promise<RecapitulativeStatementDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const range = monthRange(query);
    const scope = { tenant_id: tenantId, site_id: { in: siteIds } };
    const original_invoice = { is: { tax_case: { in: EU_TAX_CASES } } };

    const [invoices, creditNotes, reversals] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          ...scope,
          tax_case: { in: EU_TAX_CASES },
          status: {
            notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED],
          },
          date_day: range,
        },
        select: { snapshot: true },
      }),
      this.prisma.creditNote.findMany({
        where: {
          ...scope,
          original_invoice,
          status: {
            in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
          },
          date: range,
        },
        select: { snapshot: true },
      }),
      this.prisma.creditNote.findMany({
        where: {
          ...scope,
          original_invoice,
          status: CreditNoteStatus.REVERSED,
          reversal_date: range,
        },
        select: { reversal_snapshot: true },
      }),
    ]);

    return {
      rows: recapitulativeRows([
        ...invoices.map(({ snapshot }) => ({ snapshot, sign: 1 as const })),
        ...creditNotes.map(({ snapshot }) => ({
          snapshot,
          sign: -1 as const,
        })),
        // The reversal snapshot already carries negated amounts.
        ...reversals.map(({ reversal_snapshot }) => ({
          snapshot: reversal_snapshot,
          sign: -1 as const,
        })),
      ]),
    };
  }
}

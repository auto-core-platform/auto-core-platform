import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, InvoiceStatus, Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { isInvoiceSnapshotV2 } from '../../invoices/invoice-snapshot-v2.validation.js';
import {
  loadLineCategorySources,
  resolveLineCategory,
} from '../../invoices/invoice-snapshot-v2.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { orderItemsBySnapshot } from '../../sales/helpers/invoice-item-snapshot-order.js';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { resolveAccountingAllocation } from '../accounting-profile/accounting-profile.resolver.js';
import {
  buildBackfilledAllocation,
  findLinesWithoutAllocation,
} from './accounting-allocation-backfill.js';
import { assertCompleteAccountingExportScope } from './accounting-export-scope.js';
import type {
  AccountingAllocationBackfillDto,
  MissingAllocationsDto,
} from './dto/accounting-allocation-backfill.dto.js';

/**
 * AUT-2899: gives issued invoice lines without a frozen account one, so the
 * month can be exported. Only the export column of those lines is written; the
 * invoice, its snapshot and existing allocations stay as they are.
 */
@Injectable()
export class AccountingAllocationBackfillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async getMissing(invoiceId: string): Promise<MissingAllocationsDto> {
    const { profile, lines } = await this.load(invoiceId);
    return {
      debtorAccountConfigured: Boolean(profile.default_debtor_account?.trim()),
      lines: lines.map(({ item, lineNumber, suggestion }) => ({
        itemId: item.id,
        lineNumber,
        description: item.description,
        taxRate: item.tax_rate.toFixed(2),
        suggestedRevenueAccount: suggestion?.revenueAccount ?? null,
      })),
    };
  }

  async backfill(
    invoiceId: string,
    dto: AccountingAllocationBackfillDto,
  ): Promise<MissingAllocationsDto> {
    const { tenantId, invoice, profile, countryIso, lines } =
      await this.load(invoiceId);
    const debtorAccount = profile.default_debtor_account?.trim();
    if (!debtorAccount) {
      throw new UnprocessableEntityException({
        code: 'ACCOUNTING_DEBTOR_ACCOUNT_MISSING',
        message: 'The export profile has no default debtor account.',
      });
    }
    const byItemId = new Map(lines.map((line) => [line.item.id, line]));
    const writes = dto.lines.map(({ itemId, revenueAccount }) => {
      const line = byItemId.get(itemId);
      if (!line) {
        throw alreadyAllocated();
      }
      return {
        itemId,
        lineNumber: line.lineNumber,
        allocation: buildBackfilledAllocation({
          revenueAccount,
          debtorAccount,
          countryIso,
          profile,
          category: line.category,
          suggestion: line.suggestion,
        }),
      };
    });

    await this.prisma.$transaction(async (tx) => {
      for (const write of writes) {
        // Only an empty column is filled, so a concurrent request cannot overwrite.
        const { count } = await tx.invoiceItem.updateMany({
          where: {
            id: write.itemId,
            tenant_id: tenantId,
            invoice_id: invoice.id,
            accounting_snapshot: { equals: Prisma.AnyNull },
          },
          data: { accounting_snapshot: write.allocation },
        });
        if (count !== 1) {
          throw alreadyAllocated();
        }
      }
      await this.audit.recordTenantMutation(
        {
          entityType: 'Invoice',
          entityId: invoice.id,
          action: AuditLogAction.UPDATE,
          after: {
            event: 'invoice.accounting_allocation_backfilled',
            invoice_number: invoice.invoice_number,
            lines: writes,
          },
        },
        tx,
      );
    });

    return this.getMissing(invoiceId);
  }

  private async load(invoiceId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const currentUser = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const found = await this.prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        status: {
          in: [
            InvoiceStatus.FINALIZED,
            InvoiceStatus.ISSUED,
            InvoiceStatus.PAID,
          ],
        },
      },
      include: {
        items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] },
        site: { select: { id: true, code: true, name: true, is_active: true } },
        legal_entity: { select: { country_iso: true } },
      },
    });
    if (
      !found?.site ||
      !found.legal_entity ||
      !found.legal_entity_id ||
      !isInvoiceSnapshotV2(found.snapshot)
    ) {
      throw new NotFoundException('Invoice not found');
    }
    const invoice = orderItemsBySnapshot(found);
    await assertCompleteAccountingExportScope(
      this.prisma,
      tenantId,
      currentUser.id,
      [{ ...found.site, isActive: found.site.is_active }],
    );

    const profile = await this.prisma.legalEntityAccountingProfile.findFirst({
      where: { tenant_id: tenantId, legal_entity_id: found.legal_entity_id },
    });
    if (!profile) {
      throw new UnprocessableEntityException({
        code: 'EXPORT_PROFILE_NOT_READY',
        message: 'Accounting export profile is not configured.',
      });
    }

    const countryIso = found.legal_entity.country_iso;
    const missing = findLinesWithoutAllocation(invoice.items, invoice.snapshot);
    const sourcesOf = await loadLineCategorySources(
      this.prisma,
      tenantId,
      missing.map((line) => line.item),
    );
    const lines = missing.map(({ item, lineNumber }) => {
      const category = resolveLineCategory({
        invoice,
        item,
        ...sourcesOf(item),
      });
      return {
        item,
        lineNumber,
        category,
        suggestion: resolveAccountingAllocation(profile, countryIso, category),
      };
    });

    return { tenantId, invoice, profile, countryIso, lines };
  }
}

function alreadyAllocated(): ConflictException {
  return new ConflictException({
    code: 'ACCOUNTING_ALLOCATION_NOT_MISSING',
    message: 'A line already has an account.',
  });
}

import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import {
  collectiveReads,
  type CollectiveReads,
} from '../../invoices/collective/collective-invoice-reads.js';
import { collectCollectiveInvoiceProblems } from '../../invoices/collective/collective-invoice-snapshot.js';
import type { CollectiveInvoiceProblem } from '../../invoices/collective/collective-invoice.types.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { toCollectiveInput } from './collective-invoice-lines.js';
import { loadCollectiveOverview } from './collective-invoice-overview-source.js';
import { toOverviewRow } from './collective-invoice-response.js';
import type {
  CollectivePart,
  CollectiveSource,
} from './collective-invoice-source.js';
import type {
  CollectiveInvoiceOverviewDto,
  CollectiveInvoiceOverviewQueryDto,
  CollectiveOverviewRowDto,
} from './dto/collective-invoice-overview.dto.js';

/** AUT-4540: all collective invoices one company could issue for a month. Reads only, without locks. */
@Injectable()
export class CollectiveInvoiceOverviewService {
  private readonly logger = new Logger(CollectiveInvoiceOverviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async overview(
    query: CollectiveInvoiceOverviewQueryDto,
  ): Promise<CollectiveInvoiceOverviewDto> {
    const { legalEntityId, month, page = 1 } = query;
    const tenantId = await this.tenantContext.getTenantId();
    const found = await loadCollectiveOverview(this.prisma, {
      tenantId,
      authorizedSiteIds: await this.siteContext.listAuthorizedSiteIds(),
      legalEntityId,
      month,
      page,
    });
    const now = new Date();
    const reads = collectiveReads(this.prisma, {
      tenantId,
      legalEntityId,
      customerIds: [...new Set(found.sources.map((row) => row.recipient.id))],
      resolvedAt: now,
      lockLogo: false,
    });
    const rows: CollectiveOverviewRowDto[] = [];
    for (const source of found.sources) {
      for (const [index, part] of source.parts.entries()) {
        const problems = await this.problemsOf(source, part, reads, now);
        rows.push(toOverviewRow(source, index, problems, now));
        // The check of the printed document is CPU work; other requests get their turn between two rows.
        await setImmediate();
      }
    }
    return {
      month,
      page: found.page,
      page_count: found.pageCount,
      group_count: found.groupCount,
      rows,
    };
  }

  /** A check that fails unexpectedly stops its own row, not the page. */
  private async problemsOf(
    source: CollectiveSource,
    part: CollectivePart,
    reads: CollectiveReads,
    now: Date,
  ): Promise<CollectiveInvoiceProblem[]> {
    try {
      const input = toCollectiveInput(source, part, {
        id: randomUUID(),
        issueDate: now,
      });
      return await collectCollectiveInvoiceProblems(this.prisma, input, reads);
    } catch (error) {
      const { recipientCustomerId, siteId, month } = source.scope;
      this.logger.error(
        `Collective invoice check failed: recipient ${recipientCustomerId}, site ${siteId}, month ${month}`,
        error instanceof Error ? error.stack : undefined,
      );
      return [{ code: 'HTTP_500' }];
    }
  }
}

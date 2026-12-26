import { LegacyDocumentType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * How many imported invoices and credit memos of the previous system are dated in a period, for
 * reports that leave them out and have to say so (AUT-4519). A count only: no amounts leave here.
 */
export function countImportedInvoices(
  prisma: PrismaService,
  filter: {
    tenantId: string;
    siteIds: string[];
    /** Also count documents that were imported without a site. */
    withoutSite: boolean;
    from: string;
    to: string;
  },
): Promise<number> {
  const siteIds = { in: filter.siteIds };
  return prisma.legacyDocument.count({
    where: {
      tenant_id: filter.tenantId,
      ...(filter.withoutSite
        ? { OR: [{ site_id: siteIds }, { site_id: null }] }
        : { site_id: siteIds }),
      doc_type: {
        in: [LegacyDocumentType.INVOICE, LegacyDocumentType.CREDIT_MEMO],
      },
      doc_date: {
        gte: new Date(`${filter.from}T00:00:00.000Z`),
        lte: new Date(`${filter.to}T00:00:00.000Z`),
      },
      superseded_by_run_id: null,
    },
  });
}

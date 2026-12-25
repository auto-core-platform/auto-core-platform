import type { PrismaService } from '../../../prisma/prisma.service.js';

/** One company and a range of whole months; `siteIds` are all sites of the company. */
export type NotExportedScope = {
  prisma: PrismaService;
  tenantId: string;
  legalEntityId: string;
  siteIds: string[];
  dateFrom: Date;
  dateTo: Date;
};

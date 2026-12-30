import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertTyreStorageRead } from './tyre-storage-access.js';
import {
  parseTyreSetResolveInput,
  type TyreSetResolveTarget,
} from './tyre-set-resolve.parser.js';

export type TyreSetResolveResult = {
  id: string;
  siteId: string;
  siteName: string;
};

/** Same body for every miss, so nothing reveals whether a set exists elsewhere. */
function notFound(): NotFoundException {
  return new NotFoundException({ code: 'TYRE_SET_NOT_FOUND' });
}

function targetWhere(target: TyreSetResolveTarget): Prisma.TyreSetWhereInput {
  switch (target.kind) {
    case 'id':
      return { id: target.id };
    case 'code':
      return { id: { startsWith: target.prefix } };
    case 'number':
      return { number: target.number };
  }
}

@Injectable()
export class TyreSetResolveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async resolve(code: string): Promise<TyreSetResolveResult> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.prisma.tyreStorageSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { tyre_qr_scan_enabled: true },
    });
    if (!settings?.tyre_qr_scan_enabled) throw notFound();
    const target = parseTyreSetResolveInput(code);
    if (!target) throw notFound();

    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    if (siteIds.length === 0) throw notFound();

    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        ...targetWhere(target),
      },
      select: { id: true, site_id: true, site: { select: { name: true } } },
      take: 2,
    });
    if (rows.length === 0) throw notFound();
    if (rows.length > 1) {
      throw new NotFoundException({ code: 'TYRE_SET_CODE_AMBIGUOUS' });
    }
    const [row] = rows;
    return { id: row.id, siteId: row.site_id, siteName: row.site.name };
  }
}

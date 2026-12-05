import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import { assertTyreStorageRead } from './tyre-storage-access.js';
import { parseTyreSetResolveInput } from './tyre-set-resolve.parser.js';

export type TyreSetResolveResult = {
  id: string;
  siteId: string;
  siteName: string;
};

/** Same body for every miss, so nothing reveals whether a set exists elsewhere. */
function notFound(): NotFoundException {
  return new NotFoundException({ code: 'TYRE_SET_NOT_FOUND' });
}

@Injectable()
export class TyreSetResolveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async resolve(code: string): Promise<TyreSetResolveResult> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const settings = await this.prisma.tyreStorageSettings.findUnique({
      where: { tenant_id: tenantId },
      select: { tyre_qr_scan_enabled: true },
    });
    if (!settings?.tyre_qr_scan_enabled) throw notFound();
    const target = parseTyreSetResolveInput(code);
    if (!target) throw notFound();

    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const memberships = await this.prisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: user.id,
        is_active: true,
        site: { is_active: true },
      },
      select: { site_id: true },
    });
    const siteIds = memberships.map((m) => m.site_id);
    if (siteIds.length === 0) throw notFound();

    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        ...(target.kind === 'id'
          ? { id: target.id }
          : { id: { startsWith: target.prefix } }),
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

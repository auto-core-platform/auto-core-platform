import { toNoticeRecordDto } from '../../finance/dunning/notice/dunning-notice.mapper.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { buildActivityKeysetClause } from './customer-activity.cursor.js';
import type { CustomerActivitySourceAdapter } from './customer-activity.types.js';

/** AUT-1083: dunning letters that were sent; a later cancellation stays visible. Nothing while dunning is off. */
export function createDunningNoticeAdapter(
  prisma: PrismaService,
): CustomerActivitySourceAdapter {
  return {
    type: 'dunning_notice',
    isPermitted: (access) => access.permissions.has('finance.dunning.run'),
    async fetchItems(ctx, cursor, take) {
      if (ctx.authorizedSiteIds.length === 0) return [];
      const settings = await prisma.financeSettings.findFirst({
        where: { tenant_id: ctx.tenantId },
        select: { dunning_enabled: true },
      });
      if (!settings?.dunning_enabled) return [];
      const keyset = buildActivityKeysetClause(
        'sent_at',
        'dunning_notice',
        cursor,
      );
      const siteIds = [...ctx.authorizedSiteIds];
      const base = {
        tenant_id: ctx.tenantId,
        customer_id: ctx.customerId,
        sent_at: { not: null },
        positions: {
          some: {},
          every: { invoice: { site_id: { in: siteIds } } },
        },
      };
      const rows = await prisma.dunningNotice.findMany({
        where: keyset ? { AND: [base, keyset] } : base,
        orderBy: [{ sent_at: 'desc' }, { id: 'desc' }],
        take,
      });
      return rows.map((row) => {
        const notice = toNoticeRecordDto(row);
        return {
          id: notice.id,
          type: 'dunning_notice' as const,
          occurred_at: notice.sentAt!,
          title: notice.noticeNumber,
          ref_id: notice.id,
          ref_link: null,
          summary: {
            status: notice.status,
            level: notice.level,
            channel: notice.sentChannel,
            total_gross: Number(notice.total),
            reason: notice.cancelReason,
          },
        };
      });
    },
  };
}

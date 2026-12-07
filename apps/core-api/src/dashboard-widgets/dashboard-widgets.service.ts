import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type DashboardWidget } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { acquireGuardedPriceAdvisoryLock } from '../inventory/guarded-price-operation-locks.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateDashboardWidgetDto,
  DASHBOARD_WIDGET_LIMIT,
  DashboardWidgetDto,
  DashboardWidgetsListResponseDto,
  ImportDashboardWidgetItemDto,
  ImportDashboardWidgetsDto,
  ImportDashboardWidgetsResponseDto,
  type DashboardWidgetDisplayType,
  type DashboardWidgetMetricCalculation,
} from './dto/dashboard-widgets.dto.js';

function isPrismaUniqueError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function mapWidget(row: DashboardWidget): DashboardWidgetDto {
  return {
    id: row.id,
    name: row.name,
    sourceKey: row.source_key,
    sourceLabel: row.source_label,
    href: row.href,
    displayType: row.display_type as DashboardWidgetDisplayType,
    ...(row.group_by_field ? { groupByField: row.group_by_field } : {}),
    ...(row.metric_calculation
      ? {
          metricCalculation:
            row.metric_calculation as DashboardWidgetMetricCalculation,
        }
      : {}),
    ...(row.metric_field ? { metricField: row.metric_field } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

/** A widget links to an in-app path; anything else (absolute or protocol-relative URLs) is rejected. */
function isInAppHref(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//');
}

function invalidWidget(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'DASHBOARD_WIDGET_INVALID',
    message: 'Invalid dashboard widget.',
  });
}

function widgetData(
  item: Omit<CreateDashboardWidgetDto, 'id'>,
): Omit<Prisma.DashboardWidgetUncheckedCreateInput, 'tenant_id' | 'user_id'> {
  const name = item.name.trim();
  if (!name || !isInAppHref(item.href)) {
    throw invalidWidget();
  }
  return {
    name,
    source_key: item.sourceKey,
    source_label: item.sourceLabel,
    href: item.href,
    display_type: item.displayType,
    group_by_field: item.groupByField ?? null,
    metric_calculation: item.metricCalculation ?? null,
    metric_field: item.metricField ?? null,
  };
}

function parseCreatedAt(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) || parsed.getTime() > Date.now()
    ? undefined
    : parsed;
}

function widgetIdentity(widget: {
  name: string;
  source_key: string;
  href: string;
  display_type: string;
}): string {
  return JSON.stringify([
    widget.name.toLowerCase(),
    widget.source_key,
    widget.href,
    widget.display_type,
  ]);
}

async function acquireWidgetLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
): Promise<void> {
  await acquireGuardedPriceAdvisoryLock(
    tx,
    tenantId,
    userId,
    'dashboard_widgets',
  );
}

async function countWidgets(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
): Promise<number> {
  return tx.dashboardWidget.count({
    where: { tenant_id: tenantId, user_id: userId },
  });
}

@Injectable()
export class DashboardWidgetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(): Promise<DashboardWidgetsListResponseDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const rows = await this.prisma.dashboardWidget.findMany({
      where: { tenant_id: tenantId, user_id: userId },
      // Oldest first: the dashboard appends new widgets at the end (AUT-1258).
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: DASHBOARD_WIDGET_LIMIT,
    });
    return { data: rows.map(mapWidget) };
  }

  async create(dto: CreateDashboardWidgetDto): Promise<DashboardWidgetDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const data = widgetData(dto);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await acquireWidgetLock(tx, tenantId, userId);
        const existing = await tx.dashboardWidget.findFirst({
          where: { id: dto.id, tenant_id: tenantId, user_id: userId },
        });
        if (existing) return existing;

        if (
          (await countWidgets(tx, tenantId, userId)) >= DASHBOARD_WIDGET_LIMIT
        ) {
          throw new UnprocessableEntityException({
            code: 'DASHBOARD_WIDGET_LIMIT',
            message: `Maximum of ${DASHBOARD_WIDGET_LIMIT} dashboard widgets reached.`,
          });
        }
        return tx.dashboardWidget.create({
          data: { id: dto.id, tenant_id: tenantId, user_id: userId, ...data },
        });
      });
      return mapWidget(row);
    } catch (error) {
      // The id belongs to another user or tenant: never reveal or reuse it.
      if (isPrismaUniqueError(error)) throw invalidWidget();
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const { count } = await this.prisma.dashboardWidget.deleteMany({
      where: { id, tenant_id: tenantId, user_id: userId },
    });
    if (count === 0) {
      throw new NotFoundException('Dashboard widget not found.');
    }
  }

  /**
   * Adds the widgets one device kept in its browser. Additive and idempotent: a widget the user already has (same
   * name, source, link and display type) is skipped, so every device can import its own set without duplicates.
   */
  async importWidgets(
    dto: ImportDashboardWidgetsDto,
  ): Promise<ImportDashboardWidgetsResponseDto> {
    const { tenantId, userId } = await this.resolveCallerContext();

    return this.prisma.$transaction(async (tx) => {
      await acquireWidgetLock(tx, tenantId, userId);
      const existing = await tx.dashboardWidget.findMany({
        where: { tenant_id: tenantId, user_id: userId },
        select: {
          name: true,
          source_key: true,
          href: true,
          display_type: true,
        },
      });
      const seen = new Set(existing.map(widgetIdentity));
      const free = DASHBOARD_WIDGET_LIMIT - existing.length;

      const accepted: ReturnType<DashboardWidgetsService['validImportItems']> =
        [];
      for (const item of this.validImportItems(dto.widgets)) {
        const identity = widgetIdentity(item.data);
        if (seen.has(identity) || accepted.length >= free) continue;
        seen.add(identity);
        accepted.push(item);
      }

      await tx.dashboardWidget.createMany({
        data: accepted.map(({ data, createdAt }) => ({
          tenant_id: tenantId,
          user_id: userId,
          ...data,
          ...(createdAt ? { createdAt } : {}),
        })),
      });
      return {
        imported: accepted.length,
        skipped: dto.widgets.length - accepted.length,
      };
    });
  }

  private validImportItems(items: ImportDashboardWidgetItemDto[]) {
    const valid: Array<{
      data: ReturnType<typeof widgetData>;
      createdAt: Date | undefined;
    }> = [];
    for (const item of items) {
      try {
        valid.push({
          data: widgetData(item),
          createdAt: parseCreatedAt(item.createdAt),
        });
      } catch {
        // Invalid legacy entries are skipped, never fatal for the import.
      }
    }
    return valid;
  }

  private async resolveCallerContext(): Promise<{
    tenantId: string;
    userId: string;
  }> {
    const tenantId = this.tenantContext.getRequiredTenantId();
    const authUser = this.tenantContext.getAuthenticatedUser();
    if (!authUser?.userId) {
      throw new ForbiddenException('Active tenant session is required.');
    }

    const member = await this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        is_active: true,
        user: { firebaseUid: authUser.userId },
      },
      select: { user_id: true },
    });
    if (!member) {
      throw new ForbiddenException('Active tenant membership is required.');
    }
    return { tenantId, userId: member.user_id };
  }
}

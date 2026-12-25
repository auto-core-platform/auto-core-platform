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
  DashboardHiddenCardsResponseDto,
  DashboardWidgetDto,
  DashboardWidgetsListResponseDto,
  ImportDashboardWidgetItemDto,
  ImportDashboardWidgetsDto,
  ImportDashboardWidgetsResponseDto,
  OfferDashboardWidgetDefaultsDto,
  OfferDashboardWidgetDefaultsResponseDto,
  ReplaceDashboardWidgetsDto,
  SetDashboardCardHiddenDto,
  SwapDashboardWidgetsDto,
  UpdateDashboardWidgetDto,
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

/**
 * Role defaults that used to link to too many orders: "ready for pickup" to all COMPLETED ones (AUT-2849), "orders by
 * status" to every order ever invoiced (AUT-2863), and "in the workshop today" to appointments only, without walk-ins
 * (AUT-2872). Each is recognised by its stored name (template key, or the DE/EN
 * title the edit dialog saved), so an edit must repair the link before the name changes.
 */
const OUTDATED_TEMPLATE_WIDGETS = [
  {
    href: '/workshop/orders?filter_statuses=COMPLETED',
    names: ['workshopReady', 'Fertig zur Abholung', 'Ready for pickup'],
    current: '/workshop/orders?filter_status=pickup',
  },
  {
    href: '/workshop/orders',
    names: ['workshopByStatus', 'Aufträge nach Status', 'Orders by status'],
    current:
      '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED',
  },
  {
    href: '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS&filter_scheduled_from=today&filter_scheduled_before=tomorrow',
    names: ['workshopToday', 'Heute geplant', 'Planned today'],
    current: '/workshop/orders?filter_status=today',
  },
];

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
    const offer = await this.prisma.dashboardWidgetDefaultsOffer.findFirst({
      where: { tenant_id: tenantId, user_id: userId },
      select: { id: true },
    });
    const employee = await this.prisma.employee.findFirst({
      where: { tenant_id: tenantId, user_id: userId, is_active: true },
      select: { role: true },
    });
    return {
      data: rows.map(mapWidget),
      defaultsOffered: Boolean(offer),
      ...(employee ? { employeeRole: employee.role } : {}),
    };
  }

  async hiddenCards(): Promise<DashboardHiddenCardsResponseDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const row = await this.prisma.dashboardHiddenCards.findFirst({
      where: { tenant_id: tenantId, user_id: userId },
      select: { card_keys: true },
    });
    return { hidden: row?.card_keys ?? [] };
  }

  /** Hides or shows one card; the lock keeps two quick toggles (or two tabs) from overwriting each other. */
  async setCardHidden({
    card,
    hidden,
  }: SetDashboardCardHiddenDto): Promise<DashboardHiddenCardsResponseDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const owner = { tenant_id: tenantId, user_id: userId };

    return this.prisma.$transaction(async (tx) => {
      await acquireWidgetLock(tx, tenantId, userId);
      const row = await tx.dashboardHiddenCards.findFirst({
        where: owner,
        select: { card_keys: true },
      });
      const others = (row?.card_keys ?? []).filter((key) => key !== card);
      const cardKeys = hidden ? [...others, card] : others;
      await tx.dashboardHiddenCards.upsert({
        where: { tenant_id_user_id: owner },
        create: { ...owner, card_keys: cardKeys },
        update: { card_keys: cardKeys },
      });
      return { hidden: cardKeys };
    });
  }

  /**
   * Records once per (tenant, user) that the role templates were offered and, only then and only on an empty
   * dashboard, creates them in the given order in one transaction. Later calls (another device, a second tab, a
   * dashboard emptied on purpose) change nothing.
   */
  async offerDefaults(
    dto: OfferDashboardWidgetDefaultsDto,
  ): Promise<OfferDashboardWidgetDefaultsResponseDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const items = this.validImportItems(dto.widgets);

    return this.prisma.$transaction(async (tx) => {
      await acquireWidgetLock(tx, tenantId, userId);
      const offered = await tx.dashboardWidgetDefaultsOffer.findFirst({
        where: { tenant_id: tenantId, user_id: userId },
        select: { id: true },
      });
      if (offered) return { created: 0 };
      await tx.dashboardWidgetDefaultsOffer.create({
        data: { tenant_id: tenantId, user_id: userId },
      });
      if ((await countWidgets(tx, tenantId, userId)) > 0) return { created: 0 };

      // Distinct, increasing timestamps: the list is ordered by createdAt, so the template order is kept.
      const base = Date.now() - items.length;
      await tx.dashboardWidget.createMany({
        data: items.map(({ data }, index) => ({
          tenant_id: tenantId,
          user_id: userId,
          ...data,
          createdAt: new Date(base + index),
        })),
      });
      return { created: items.length };
    });
  }

  /**
   * Replaces the caller's widgets in this tenant in one transaction (reset to the role templates, and its undo), so
   * the list is never half replaced. The offer is recorded too: an empty result stays empty on every device.
   */
  async replace(dto: ReplaceDashboardWidgetsDto): Promise<void> {
    const { tenantId, userId } = await this.resolveCallerContext();
    // Widgets without their own creation time get increasing ones, so the given order is kept.
    const base = Date.now() - dto.widgets.length;
    const data = dto.widgets.map((item, index) => ({
      id: item.id,
      tenant_id: tenantId,
      user_id: userId,
      ...widgetData(item),
      createdAt: parseCreatedAt(item.createdAt) ?? new Date(base + index),
    }));

    try {
      await this.prisma.$transaction(async (tx) => {
        await acquireWidgetLock(tx, tenantId, userId);
        await tx.dashboardWidgetDefaultsOffer.createMany({
          data: [{ tenant_id: tenantId, user_id: userId }],
          skipDuplicates: true,
        });
        await tx.dashboardWidget.deleteMany({
          where: { tenant_id: tenantId, user_id: userId },
        });
        await tx.dashboardWidget.createMany({ data });
      });
    } catch (error) {
      // An id belongs to another user or tenant: nothing is changed.
      if (isPrismaUniqueError(error)) throw invalidWidget();
      throw error;
    }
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
          data: {
            id: dto.id,
            tenant_id: tenantId,
            user_id: userId,
            ...data,
            ...(parseCreatedAt(dto.createdAt)
              ? { createdAt: parseCreatedAt(dto.createdAt) }
              : {}),
          },
        });
      });
      return mapWidget(row);
    } catch (error) {
      // The id belongs to another user or tenant: never reveal or reuse it.
      if (isPrismaUniqueError(error)) throw invalidWidget();
      throw error;
    }
  }

  /** Edits the display of one widget; the id and the position stay, and the link unless it is outdated. */
  async update(
    id: string,
    dto: UpdateDashboardWidgetDto,
  ): Promise<DashboardWidgetDto> {
    const { tenantId, userId } = await this.resolveCallerContext();
    const name = dto.name.trim();
    if (!name) throw invalidWidget();

    return this.prisma.$transaction(async (tx) => {
      await acquireWidgetLock(tx, tenantId, userId);
      for (const { href, names, current } of OUTDATED_TEMPLATE_WIDGETS) {
        await tx.dashboardWidget.updateMany({
          where: {
            id,
            tenant_id: tenantId,
            user_id: userId,
            source_key: 'workshop-orders',
            href,
            name: { in: names },
          },
          data: { href: current },
        });
      }
      const { count } = await tx.dashboardWidget.updateMany({
        where: { id, tenant_id: tenantId, user_id: userId },
        data: {
          name,
          display_type: dto.displayType,
          group_by_field: dto.groupByField ?? null,
          metric_calculation: dto.metricCalculation ?? null,
          metric_field: dto.metricField ?? null,
        },
      });
      if (count === 0) {
        throw new NotFoundException('Dashboard widget not found.');
      }
      const row = await tx.dashboardWidget.findFirstOrThrow({
        where: { id, tenant_id: tenantId, user_id: userId },
      });
      return mapWidget(row);
    });
  }

  /**
   * Exchanges the positions of two widgets (the list is ordered by creation time) in one transaction, so a move
   * never loses or duplicates a widget, whatever the widgets look like.
   */
  async swap(dto: SwapDashboardWidgetsDto): Promise<void> {
    const { tenantId, userId } = await this.resolveCallerContext();
    if (dto.firstId === dto.secondId) throw invalidWidget();

    await this.prisma.$transaction(async (tx) => {
      await acquireWidgetLock(tx, tenantId, userId);
      const rows = await tx.dashboardWidget.findMany({
        where: {
          id: { in: [dto.firstId, dto.secondId] },
          tenant_id: tenantId,
          user_id: userId,
        },
      });
      const first = rows.find((row) => row.id === dto.firstId);
      const second = rows.find((row) => row.id === dto.secondId);
      if (!first || !second) {
        throw new NotFoundException('Dashboard widget not found.');
      }
      const [earlier, later] = [first, second].sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      // Equal timestamps are ordered by id, so the widget that moves back gets one millisecond more.
      const tied = earlier.createdAt.getTime() === later.createdAt.getTime();
      await tx.dashboardWidget.update({
        where: { id: earlier.id },
        data: {
          createdAt: tied
            ? new Date(later.createdAt.getTime() + 1)
            : later.createdAt,
        },
      });
      await tx.dashboardWidget.update({
        where: { id: later.id },
        data: { createdAt: earlier.createdAt },
      });
    });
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

import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import type {
  TyrePreparationResponseDto,
  TyrePrepareListResponseDto,
} from './dto/tyre-prepare.dto.js';
import {
  loadSiteCalendar,
  resolvePrepareTargetDate,
} from './tyre-prepare-target-date.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { loadPrepareRows } from './tyre-prepare-list.read.js';
import {
  loadShelfReturns,
  shelfReturnReason,
} from './tyre-set-staging.read.js';
import {
  assertTyreStorageInspect,
  assertTyreStorageRead,
} from './tyre-storage-access.js';
import { TyreStorageClock } from './tyre-storage.clock.js';

const DEFAULT_SWAP = {
  summer_swap_month: 3,
  summer_swap_day: 1,
  winter_swap_month: 10,
  winter_swap_day: 1,
};

/**
 * "Morgen vorbereiten": tyre jobs of a target day plus the prepared tick.
 * The tick follows the workshop order (not a day) and stays out of the
 * TyreSetEvent ledger. Ticking reuses `tyre.set.inspect`, so tightening that
 * permission tightens preparing as well.
 */
@Injectable()
export class TyrePrepareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly clock: TyreStorageClock,
    private readonly realtime: DashboardRealtimeService,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  async list(date?: string): Promise<TyrePrepareListResponseDto> {
    assertTyreStorageRead(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const settings = await this.requireEnabledSettings(tenantId);
    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    const targetDate =
      date ??
      resolvePrepareTargetDate({
        now: this.clock.now(),
        timezone: timeZone,
        leadWorkingDays: settings.prepare_lead_working_days,
        calendar: await this.loadCalendar(tenantId, siteId),
      });
    const rows = await loadPrepareRows(
      this.prisma,
      { tenantId, siteId },
      {
        targetDate,
        timeZone,
        swap: settings,
        canReadCustomer: await canReadCustomerData(
          this.tenantContext,
          this.permissionResolver,
        ),
      },
    );
    return {
      targetDate,
      returns: await loadShelfReturns(
        this.prisma,
        { tenantId, siteId },
        timeZone,
      ),
      leadWorkingDays: settings.prepare_lead_working_days,
      state: rows.tooMany ? 'TYRE_PREPARE_TOO_MANY' : 'OK',
      items: rows.items,
    };
  }

  async tick(
    tyreSetId: string,
    workshopOrderId: string,
  ): Promise<TyrePreparationResponseDto> {
    assertTyreStorageInspect(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.requireEnabledSettings(tenantId);
    const set = await this.prisma.tyreSet.findFirst({
      where: { id: tyreSetId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, status: true, vehicle_id: true },
    });
    if (!set) throw new NotFoundException(`Tyre set ${tyreSetId} not found`);
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: set.vehicle_id ?? '',
      },
      select: { id: true, status: true, scheduled_start_at: true },
    });
    if (!order) {
      throw new NotFoundException(
        `Workshop order ${workshopOrderId} not found`,
      );
    }
    if (set.status !== 'IN_STORAGE') {
      throw new ConflictException({ code: 'TYRE_SET_STATE_CHANGED' });
    }
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const key = {
      tenant_id: tenantId,
      tyre_set_id: set.id,
      workshop_order_id: order.id,
    };
    const existing = await this.prisma.tyreSetPreparation.findFirst({
      where: key,
    });
    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    if (
      existing &&
      existing.unprepared_at === null &&
      !shelfReturnReason(existing.prepared_for_start_at, order, timeZone)
    ) {
      return toResponse(set.id, order.id, existing.prepared_at);
    }
    const preparedAt = this.clock.now();
    const written = existing
      ? await this.prisma.tyreSetPreparation.update({
          where: { id: existing.id },
          data: {
            prepared_at: preparedAt,
            prepared_for_start_at: order.scheduled_start_at,
            prepared_by_user_id: user.id,
            unprepared_at: null,
            unprepared_by_user_id: null,
          },
        })
      : await this.createOrReadActive(
          {
            ...key,
            site_id: siteId,
            prepared_for_start_at: order.scheduled_start_at,
          },
          user.id,
          preparedAt,
        );
    this.emit(tenantId, siteId, set.id);
    return toResponse(set.id, order.id, written.prepared_at);
  }

  async untick(
    tyreSetId: string,
    workshopOrderId: string,
    expectedPreparedAt: string,
    returned = false,
  ): Promise<TyrePreparationResponseDto> {
    assertTyreStorageInspect(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.requireEnabledSettings(tenantId);
    const row = await this.prisma.tyreSetPreparation.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        tyre_set_id: tyreSetId,
        workshop_order_id: workshopOrderId,
      },
    });
    if (!row) throw new NotFoundException('Preparation not found');
    if (row.unprepared_at !== null) {
      return toResponse(tyreSetId, workshopOrderId, null);
    }
    const expected = new Date(expectedPreparedAt);
    if (row.prepared_at.getTime() !== expected.getTime()) {
      throw new ConflictException({ code: 'TYRE_PREPARATION_CHANGED' });
    }
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const now = this.clock.now();
    const updated = await this.prisma.tyreSetPreparation.updateMany({
      where: { id: row.id, prepared_at: expected, unprepared_at: null },
      data: {
        unprepared_at: now,
        unprepared_by_user_id: user.id,
        ...(returned ? { returned_at: now } : {}),
      },
    });
    if (updated.count === 0) {
      throw new ConflictException({ code: 'TYRE_PREPARATION_CHANGED' });
    }
    if (returned) {
      // The wheels are back, so older ticks of other orders are done as well.
      await this.prisma.tyreSetPreparation.updateMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          tyre_set_id: tyreSetId,
          unprepared_at: null,
          prepared_at: { lte: expected },
        },
        data: { unprepared_at: now, unprepared_by_user_id: user.id },
      });
    }
    this.emit(tenantId, siteId, tyreSetId);
    return toResponse(tyreSetId, workshopOrderId, null);
  }

  private async createOrReadActive(
    key: {
      tenant_id: string;
      site_id: string;
      tyre_set_id: string;
      workshop_order_id: string;
      prepared_for_start_at: Date | null;
    },
    userId: string,
    preparedAt: Date,
  ) {
    try {
      return await this.prisma.tyreSetPreparation.create({
        data: {
          ...key,
          prepared_by_user_id: userId,
          prepared_at: preparedAt,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.prisma.tyreSetPreparation.findFirstOrThrow({
          where: {
            tenant_id: key.tenant_id,
            tyre_set_id: key.tyre_set_id,
            workshop_order_id: key.workshop_order_id,
          },
        });
      }
      throw error;
    }
  }

  private emit(tenantId: string, siteId: string, tyreSetId: string): void {
    this.realtime.emitEntityUpdated(tenantId, {
      type: 'TYRE_SET',
      action: 'UPDATED',
      entityId: tyreSetId,
      siteId,
    });
  }

  /** Flag off (or no settings row yet) hides the feature as 404. */
  private async requireEnabledSettings(tenantId: string) {
    const settings = await this.prisma.tyreStorageSettings.findFirst({
      where: { tenant_id: tenantId },
    });
    if (!settings?.tyre_prepare_list_enabled) {
      throw new NotFoundException();
    }
    return { ...DEFAULT_SWAP, ...settings };
  }

  private loadCalendar(tenantId: string, siteId: string) {
    return loadSiteCalendar(this.prisma, tenantId, siteId);
  }
}

function toResponse(
  tyreSetId: string,
  workshopOrderId: string,
  preparedAt: Date | null,
): TyrePreparationResponseDto {
  return {
    tyreSetId,
    workshopOrderId,
    prepared: preparedAt !== null,
    preparedAt: preparedAt ? preparedAt.toISOString() : null,
  };
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type BayKind,
  Prisma,
  WorkshopBookingRequestReason,
  WorkshopBookingRequestStatus,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { isEmailDeliveryAvailable } from '../notifications/notification-delivery.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  OnlineBookingNotificationService,
  type OnlineBookingEmailResult,
} from './online-booking-notification.service.js';
import {
  CreateWorkshopAppointmentTypeDto,
  UpdateOnlineBookingSettingsDto,
  UpdateWorkshopAppointmentTypeDto,
} from './dto/online-booking.dto.js';
import {
  APPOINTMENT_TYPE_SEEDS,
  MAX_PUBLIC_SLUG_LENGTH,
  ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN_CODE,
  ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND_CODE,
  ONLINE_BOOKING_DISABLED_CODE,
  ONLINE_BOOKING_SLUG_INVALID_CODE,
  ONLINE_BOOKING_SLUG_TAKEN_CODE,
  ONLINE_BOOKING_WINDOW_EMPTY_CODE,
  APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE,
  PUBLIC_SLUG_PATTERN,
} from './online-booking.constants.js';
import { isBookingWindowEmpty } from './online-booking-limits.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

type AppointmentTypeRow = {
  id: string;
  name: string;
  default_duration_minutes: number;
  is_online_bookable: boolean;
  required_bay_kind: BayKind | null;
  is_active: boolean;
  sort_order: number;
};

function mapType(row: AppointmentTypeRow) {
  return {
    id: row.id,
    name: row.name,
    defaultDurationMinutes: row.default_duration_minutes,
    isOnlineBookable: row.is_online_bookable,
    requiredBayKind: row.required_bay_kind,
    isActive: row.is_active,
    sortOrder: row.sort_order,
  };
}

const OPEN_STATUSES: WorkshopBookingRequestStatus[] = [
  WorkshopBookingRequestStatus.HELD,
  WorkshopBookingRequestStatus.PENDING_VERIFICATION,
];

const ADMIN_ROLES: readonly string[] = ['OWNER', 'ADMIN'];
const ADVISOR_ROLES: readonly string[] = ['OWNER', 'ADMIN', 'SALES'];

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** `[a-z0-9-]` base of a generated slug; the random suffix keeps it globally unique. */
export function buildPublicSlug(siteName: string, suffix: string): string {
  const base = siteName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_PUBLIC_SLUG_LENGTH - suffix.length - 1);
  return base ? `${base}-${suffix}` : `werkstatt-${suffix}`;
}

type RuleRow = {
  min_lead_hours: number;
  max_days_ahead: number;
  daily_online_cap: number;
  online_share_percent: number;
  hold_ttl_hours: number;
};

function mapRules(row: RuleRow | null) {
  if (!row) return null;
  return {
    minLeadHours: row.min_lead_hours,
    maxDaysAhead: row.max_days_ahead,
    dailyOnlineCap: row.daily_online_cap,
    onlineSharePercent: row.online_share_percent,
    holdTtlHours: row.hold_ttl_hours,
  };
}

function mapSiteSettings(
  row: (RuleRow & { privacy_notice_url: string | null }) | null,
) {
  return {
    rules: mapRules(row),
    privacyNoticeUrl: row?.privacy_notice_url ?? null,
  };
}

function ruleColumns(
  dto: UpdateOnlineBookingSettingsDto,
): Prisma.WorkshopOnlineBookingSettingsUpdateManyMutationInput {
  const columns: Prisma.WorkshopOnlineBookingSettingsUpdateManyMutationInput =
    {};
  if (dto.minLeadHours !== undefined) columns.min_lead_hours = dto.minLeadHours;
  if (dto.maxDaysAhead !== undefined) columns.max_days_ahead = dto.maxDaysAhead;
  if (dto.dailyOnlineCap !== undefined)
    columns.daily_online_cap = dto.dailyOnlineCap;
  if (dto.onlineSharePercent !== undefined)
    columns.online_share_percent = dto.onlineSharePercent;
  if (dto.holdTtlHours !== undefined) columns.hold_ttl_hours = dto.holdTtlHours;
  if (dto.privacyNoticeUrl !== undefined)
    columns.privacy_notice_url = dto.privacyNoticeUrl;
  return columns;
}

@Injectable()
export class OnlineBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly notifications: OnlineBookingNotificationService,
  ) {}

  /** Defence in depth next to the operation table (ADR-0013 roles). */
  private assertRole(allowed: readonly string[]) {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (
      (!role || !allowed.includes(role)) &&
      !TenantContextStorage.isGrantedByCustomRole()
    ) {
      throw new ForbiddenException('Missing permission for this operation.');
    }
  }

  async getSettings() {
    this.assertRole(ADVISOR_ROLES);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.findSiteId();
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { online_booking_enabled: true },
    });
    const enabled = tenant?.online_booking_enabled ?? false;
    const openRequestCount = enabled
      ? await this.prisma.workshopBookingRequest.count({
          where: { tenant_id: tenantId, status: { in: OPEN_STATUSES } },
        })
      : 0;
    const sites = enabled ? await this.listSiteStatuses(tenantId, siteId) : [];
    const active = sites.find((site) => site.isActive);
    const settings =
      enabled && siteId
        ? await this.prisma.workshopOnlineBookingSettings.findFirst({
            where: { tenant_id: tenantId, site_id: siteId },
            select: {
              public_slug: true,
              min_lead_hours: true,
              max_days_ahead: true,
              daily_online_cap: true,
              online_share_percent: true,
              hold_ttl_hours: true,
              privacy_notice_url: true,
            },
          })
        : null;
    const site =
      enabled && siteId
        ? await this.prisma.site.findFirst({
            where: { id: siteId, tenant_id: tenantId },
            select: { slot_minutes: true },
          })
        : null;
    return {
      enabled,
      slotMinutes: site?.slot_minutes ?? null,
      openRequestCount,
      siteId: enabled ? siteId : null,
      siteName: active?.name ?? null,
      publicSlug: active?.publicSlug ?? null,
      sites,
      emailDeliveryAvailable: isEmailDeliveryAvailable(),
      ...mapSiteSettings(settings),
    };
  }

  /** Booking link state per site: the switch is tenant-wide, the link belongs to one site. */
  private async listSiteStatuses(
    tenantId: string,
    activeSiteId: string | null,
  ) {
    const [sites, links] = await Promise.all([
      this.prisma.site.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.workshopOnlineBookingSettings.findMany({
        where: { tenant_id: tenantId },
        select: { site_id: true, public_slug: true },
      }),
    ]);
    const slugBySite = new Map(links.map((l) => [l.site_id, l.public_slug]));
    return sites.map((site) => ({
      siteId: site.id,
      name: site.name,
      publicSlug: slugBySite.get(site.id) ?? null,
      isActive: site.id === activeSiteId,
    }));
  }

  async updateSettings(dto: UpdateOnlineBookingSettingsDto) {
    this.assertRole(ADMIN_ROLES);
    if (
      dto.publicSlug !== undefined &&
      !PUBLIC_SLUG_PATTERN.test(dto.publicSlug)
    ) {
      throw new BadRequestException({
        code: ONLINE_BOOKING_SLUG_INVALID_CODE,
        message: 'The booking link must be 3-48 characters: a-z, 0-9, hyphen.',
      });
    }
    const tenantId = await this.tenantContext.getTenantId();
    if (dto.enabled !== undefined) {
      await this.setEnabled(tenantId, dto.enabled);
    }
    if (dto.publicSlug !== undefined) {
      await this.setPublicSlug(tenantId, dto.publicSlug);
    } else if (dto.createLink === true) {
      await this.assertEnabled(tenantId);
      await this.ensureSiteSlug(tenantId);
    }
    const rules = ruleColumns(dto);
    if (Object.keys(rules).length > 0) {
      await this.setRules(tenantId, rules);
    }
    return this.getSettings();
  }

  /**
   * Switching off closes every open request in the same transaction (HELD frees its bay, PENDING_VERIFICATION never
   * held one) with reason `ONLINE_BOOKING_DISABLED`; each verified customer gets exactly one closing mail.
   */
  private async closeOpenRequestsInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<OnlineBookingEmailResult[]> {
    const open = await tx.workshopBookingRequest.findMany({
      where: { tenant_id: tenantId, status: { in: OPEN_STATUSES } },
      select: {
        id: true,
        site_id: true,
        email_normalized: true,
        verified_at: true,
      },
      orderBy: { id: 'asc' },
    });
    const mails: OnlineBookingEmailResult[] = [];
    const mailed = new Set<string>();
    const now = new Date();
    for (const row of open) {
      const closed = await tx.workshopBookingRequest.updateMany({
        where: {
          id: row.id,
          tenant_id: tenantId,
          site_id: row.site_id,
          status: { in: OPEN_STATUSES },
        },
        data: {
          status: WorkshopBookingRequestStatus.EXPIRED,
          reason: WorkshopBookingRequestReason.ONLINE_BOOKING_DISABLED,
          decided_at: now,
          otp_hash: null,
        },
      });
      if (closed.count === 0) continue;
      // One closing mail per customer (email), however many requests they held; the text names no appointment.
      if (!row.verified_at || mailed.has(row.email_normalized)) continue;
      mailed.add(row.email_normalized);
      mails.push(
        await this.notifications.enqueueRejectedInTx(tx, {
          tenantId,
          siteId: row.site_id,
          requestId: row.id,
          reason: 'ONLINE_BOOKING_DISABLED',
        }),
      );
    }
    return mails;
  }

  private async setEnabled(tenantId: string, enabled: boolean) {
    const mails = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: enabled },
        select: { default_locale: true },
      });
      if (!enabled) return this.closeOpenRequestsInTx(tx, tenantId);
      const existing = await tx.workshopAppointmentType.count({
        where: { tenant_id: tenantId },
      });
      if (existing === 0) {
        const locale = tenant.default_locale === 'en' ? 'en' : 'de';
        await tx.workshopAppointmentType.createMany({
          data: APPOINTMENT_TYPE_SEEDS.map((seed, index) => ({
            tenant_id: tenantId,
            name: seed[locale],
            default_duration_minutes: seed.minutes,
            is_online_bookable: true,
            sort_order: index,
            seed_key: seed.key,
          })),
        });
      }
      return [];
    });
    for (const mail of mails) {
      await this.notifications.wakeUp(mail, tenantId);
    }
    if (enabled) {
      await this.ensureSiteSlug(tenantId);
    }
  }

  private async ensureSiteSlug(tenantId: string) {
    const siteId = await this.siteContext.findSiteId();
    if (!siteId) return;
    const existing = await this.prisma.workshopOnlineBookingSettings.findFirst({
      where: { tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (existing) return;
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: { name: true },
    });
    if (!site) return;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await this.prisma.workshopOnlineBookingSettings.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            public_slug: buildPublicSlug(
              site.name,
              randomBytes(3).toString('hex'),
            ),
          },
        });
        return;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const raced = await this.prisma.workshopOnlineBookingSettings.findFirst(
          {
            where: { tenant_id: tenantId, site_id: siteId },
            select: { id: true },
          },
        );
        if (raced) return;
      }
    }
  }

  /** Rules belong to the site of the request; they apply to the next slot list and booking (the public service reads them per call). */
  private async setRules(
    tenantId: string,
    rules: Prisma.WorkshopOnlineBookingSettingsUpdateManyMutationInput,
  ) {
    await this.assertEnabled(tenantId);
    const siteId = await this.siteContext.getSiteId();
    await this.ensureSiteSlug(tenantId);
    await this.assertWindowNotEmpty(tenantId, siteId, rules);
    const updated = await this.prisma.workshopOnlineBookingSettings.updateMany({
      where: { tenant_id: tenantId, site_id: siteId },
      data: rules,
    });
    if (updated.count === 0) {
      throw new NotFoundException('Online booking settings not found.');
    }
  }

  /** Lead time and horizon are checked together; a field that is not sent is read from the stored row. */
  private async assertWindowNotEmpty(
    tenantId: string,
    siteId: string,
    rules: Prisma.WorkshopOnlineBookingSettingsUpdateManyMutationInput,
  ) {
    if (
      rules.min_lead_hours === undefined &&
      rules.max_days_ahead === undefined
    )
      return;
    const stored = await this.prisma.workshopOnlineBookingSettings.findFirst({
      where: { tenant_id: tenantId, site_id: siteId },
      select: { min_lead_hours: true, max_days_ahead: true },
    });
    const minLeadHours = Number(rules.min_lead_hours ?? stored?.min_lead_hours);
    const maxDaysAhead = Number(rules.max_days_ahead ?? stored?.max_days_ahead);
    if (isBookingWindowEmpty({ minLeadHours, maxDaysAhead })) {
      throw new BadRequestException({
        code: ONLINE_BOOKING_WINDOW_EMPTY_CODE,
        message: `Die Vorlaufzeit (${minLeadHours} Std.) liegt jenseits des Buchungszeitraums (${maxDaysAhead} Tage): Es gäbe nie einen buchbaren Termin.`,
      });
    }
  }

  /** An online bookable, active type needs an active bay of its required kind at any active site of the tenant, else customers pick it and see no slot. */
  private async assertBayForType(
    tenantId: string,
    type: {
      isOnlineBookable: boolean;
      isActive: boolean;
      requiredBayKind: BayKind | null;
    },
  ) {
    if (!type.isOnlineBookable || !type.isActive || !type.requiredBayKind)
      return;
    // Types are shared by all sites of the tenant: one active bay of that kind at any active site is enough.
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true },
    });
    const bays = await this.prisma.bay.count({
      where: {
        tenant_id: tenantId,
        site_id: { in: sites.map((site) => site.id) },
        is_active: true,
        kind: type.requiredBayKind,
      },
    });
    if (bays === 0) {
      throw new BadRequestException({
        code: APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE,
        message:
          'Für diese Bühnenart gibt es keine aktive Bühne: Die Terminart wäre online nicht buchbar.',
      });
    }
  }

  private async setPublicSlug(tenantId: string, publicSlug: string) {
    await this.assertEnabled(tenantId);
    const siteId = await this.siteContext.getSiteId();
    try {
      await this.prisma.workshopOnlineBookingSettings.upsert({
        where: { tenant_id_site_id: { tenant_id: tenantId, site_id: siteId } },
        create: {
          tenant_id: tenantId,
          site_id: siteId,
          public_slug: publicSlug,
        },
        update: { public_slug: publicSlug },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: ONLINE_BOOKING_SLUG_TAKEN_CODE,
          message: 'This booking link is already in use.',
        });
      }
      throw error;
    }
  }

  private async assertEnabled(tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { online_booking_enabled: true },
    });
    if (!tenant?.online_booking_enabled) {
      throw new ForbiddenException({
        code: ONLINE_BOOKING_DISABLED_CODE,
        message: 'Online booking is not enabled for this tenant.',
      });
    }
  }

  async listAppointmentTypes() {
    this.assertRole(ADVISOR_ROLES);
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.workshopAppointmentType.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(mapType);
  }

  async createAppointmentType(dto: CreateWorkshopAppointmentTypeDto) {
    this.assertRole(ADMIN_ROLES);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertNameFree(tenantId, dto.name);
    await this.assertBayForType(tenantId, {
      isOnlineBookable: dto.isOnlineBookable ?? false,
      isActive: true,
      requiredBayKind: dto.requiredBayKind ?? null,
    });
    const last = await this.prisma.workshopAppointmentType.aggregate({
      where: { tenant_id: tenantId },
      _max: { sort_order: true },
    });
    try {
      const created = await this.prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: dto.name,
          default_duration_minutes: dto.defaultDurationMinutes,
          is_online_bookable: dto.isOnlineBookable ?? false,
          required_bay_kind: dto.requiredBayKind ?? null,
          sort_order: (last._max.sort_order ?? -1) + 1,
        },
      });
      return mapType(created);
    } catch (error) {
      throw this.mapNameConflict(error);
    }
  }

  async updateAppointmentType(
    id: string,
    dto: UpdateWorkshopAppointmentTypeDto,
  ) {
    this.assertRole(ADMIN_ROLES);
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.workshopAppointmentType.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND_CODE,
        message: 'Appointment type not found.',
      });
    }
    if (dto.name !== undefined) {
      await this.assertNameFree(tenantId, dto.name, id);
    }
    if (
      dto.isOnlineBookable !== undefined ||
      dto.requiredBayKind !== undefined ||
      dto.isActive !== undefined
    ) {
      await this.assertBayForType(tenantId, {
        isOnlineBookable: dto.isOnlineBookable ?? existing.is_online_bookable,
        isActive: dto.isActive ?? existing.is_active,
        requiredBayKind:
          dto.requiredBayKind !== undefined
            ? dto.requiredBayKind
            : existing.required_bay_kind,
      });
    }
    try {
      const updated = await this.prisma.workshopAppointmentType.update({
        where: { id, tenant_id: tenantId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.defaultDurationMinutes !== undefined && {
            default_duration_minutes: dto.defaultDurationMinutes,
          }),
          ...(dto.isOnlineBookable !== undefined && {
            is_online_bookable: dto.isOnlineBookable,
          }),
          ...(dto.requiredBayKind !== undefined && {
            required_bay_kind: dto.requiredBayKind,
          }),
          ...(dto.isActive !== undefined && { is_active: dto.isActive }),
        },
      });
      return mapType(updated);
    } catch (error) {
      throw this.mapNameConflict(error);
    }
  }

  private async assertNameFree(
    tenantId: string,
    name: string,
    exceptId?: string,
  ) {
    const clash = await this.prisma.workshopAppointmentType.findFirst({
      where: {
        tenant_id: tenantId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId && { id: { not: exceptId } }),
      },
      select: { id: true },
    });
    if (clash) throw this.nameTakenException();
  }

  private mapNameConflict(error: unknown): unknown {
    return isUniqueViolation(error) ? this.nameTakenException() : error;
  }

  private nameTakenException() {
    return new ConflictException({
      code: ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN_CODE,
      message: 'An appointment type with this name already exists.',
    });
  }
}

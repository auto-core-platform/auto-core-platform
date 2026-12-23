import { Injectable } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type Prisma,
} from '@prisma/client';
import { loadTenantDefaultLocale } from '../common/i18n/customer-document-language.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  fingerprintContactAddress,
  normalizeContactAddress,
} from '../customer-consent/customer-consent-address-crypto.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { wakeUpAfterCommit } from '../workshop/workshop-estimate-email-queue.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { evaluateOutboxContactPermission } from '../notifications/notification-outbox-contact-guard.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import type { EnqueueNotificationInput } from '../notifications/notification-outbox.rows.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  TyreSwapReminderPreviewResponseDto,
  TyreSwapReminderRequestDto,
  TyreSwapReminderSendResponseDto,
  TyreSwapReminderSkippedDto,
  TyreSwapReminderSkipReason,
} from './dto/tyre-swap-reminder.dto.js';
import { assertTyreStorageWrite } from './tyre-storage-access.js';
import {
  loadNextWorkshopOrders,
  startOfDayInTimeZone,
} from './tyre-due-workshop-order.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import {
  buildTyreSwapBookingUrl,
  buildTyreSwapReminderDraft,
} from './tyre-swap-reminder.draft.js';
import {
  tyreSwapReminderCooldownStart,
  tyreSwapReminderSkip,
} from './tyre-swap-reminder.skip.js';

const TX_TIMEOUT_MS = 30_000;
const TYRE_CHANGE_SEED_KEY = 'tyre_change';

const SET_SELECT = {
  id: true,
  label: true,
  customer: {
    select: {
      id: true,
      type: true,
      email: true,
      first_name: true,
      last_name: true,
      company_name: true,
      salutation: true,
      title: true,
      title_suffix: true,
      letter_salutation: true,
      preferred_language: true,
      block_level: true,
    },
  },
  vehicle_id: true,
  vehicle: { select: { plate: true } },
} satisfies Prisma.TyreSetSelect;

type ReminderSet = Prisma.TyreSetGetPayload<{ select: typeof SET_SELECT }>;

/** One message to one customer about all of their sets that need a reminder. */
type Mail = {
  setIds: string[];
  input: EnqueueNotificationInput;
  draft: EmailDraft;
};

type Plan = { mails: Mail[]; skipped: TyreSwapReminderSkippedDto[] };

type MailContext = {
  tenantId: string;
  siteId: string;
  now: Date;
  sellerName: string;
  legalEntityId: string;
  bookingUrl: string | null;
  locale: Awaited<ReturnType<typeof loadTenantDefaultLocale>>;
};

/**
 * Season-swap reminders for stored tyre sets (AUT-2100). The mail goes through the notification outbox with the
 * SERVICE_REMINDER consent check, so a customer without consent or address is reported and skipped.
 */
@Injectable()
export class TyreSwapReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly outbox: NotificationOutboxService,
    private readonly wakeUps: NotificationCloudTasksService,
    private readonly clock: TyreStorageClock,
  ) {}

  async preview(
    dto: TyreSwapReminderRequestDto,
  ): Promise<TyreSwapReminderPreviewResponseDto> {
    const plan = await this.loadPlan(dto.tyreSetIds);
    const { mails, skipped } = await this.prisma.$transaction(
      (tx) => this.applyConsent(tx, plan),
      { timeout: TX_TIMEOUT_MS },
    );
    return {
      sendableIds: mails.flatMap((mail) => mail.setIds),
      mailCount: mails.length,
      skipped: inRequestOrder(dto.tyreSetIds, skipped),
      sample: mails.length
        ? { subject: mails[0].draft.subject, text: mails[0].draft.text }
        : null,
    };
  }

  async send(
    dto: TyreSwapReminderRequestDto,
  ): Promise<TyreSwapReminderSendResponseDto> {
    const { mails, skipped } = await this.loadPlan(dto.tyreSetIds);
    const now = this.clock.now();
    const tenantId = await this.tenantContext.getTenantId();
    const sentIds: string[] = [];
    const outboxIds: string[] = [];
    for (const mail of mails) {
      const enqueued = await this.enqueueMail(tenantId, mail, now);
      if (enqueued.outboxId === null) {
        skipped.push(...skipAll(mail, enqueued.reason, enqueued.date));
        continue;
      }
      sentIds.push(...mail.setIds);
      outboxIds.push(enqueued.outboxId);
    }
    for (const id of outboxIds) {
      await wakeUpAfterCommit(this.wakeUps, id, tenantId);
    }
    return {
      sentIds,
      sentCount: outboxIds.length,
      skipped: inRequestOrder(dto.tyreSetIds, skipped),
    };
  }

  /** Writes the mail and stamps its sets; a mail that already went out today is not counted again. */
  private enqueueMail(tenantId: string, mail: Mail, now: Date) {
    return this.prisma.$transaction(
      async (tx) => {
        const result = await this.outbox.enqueueInTx(tx, mail.input, now);
        if (result.blocked) {
          return { outboxId: null, reason: 'NO_CONSENT' as const };
        }
        if (!result.created) {
          return {
            outboxId: null,
            reason: 'RECENTLY_REMINDED' as const,
            date: now.toISOString(),
          };
        }
        await tx.tyreSet.updateMany({
          where: { id: { in: mail.setIds }, tenant_id: tenantId },
          data: { swap_reminded_at: now },
        });
        return { outboxId: result.id };
      },
      { timeout: TX_TIMEOUT_MS },
    );
  }

  private async applyConsent(
    tx: Prisma.TransactionClient,
    plan: Plan,
  ): Promise<Plan> {
    const mails: Mail[] = [];
    const skipped = [...plan.skipped];
    for (const mail of plan.mails) {
      const decision = await evaluateOutboxContactPermission(tx, mail.input);
      if (decision.action === 'allow') mails.push(mail);
      else skipped.push(...skipAll(mail, 'NO_CONSENT'));
    }
    return { mails, skipped };
  }

  /** Loads the requested sets of the active site and renders one message per customer; never writes. */
  private async loadPlan(ids: string[]): Promise<Plan> {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const sets = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: 'IN_STORAGE',
        id: { in: ids },
      },
      select: SET_SELECT,
    });
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity: true },
    });
    const byId = new Map(sets.map((set) => [set.id, set]));
    const found = ids.flatMap((id) => byId.get(id) ?? []);
    const skipped: TyreSwapReminderSkippedDto[] = ids
      .filter((id) => !byId.has(id))
      .map((tyreSetId) => ({ tyreSetId, reason: 'NOT_AVAILABLE' }));
    if (!site?.legal_entity.name?.trim()) {
      skipped.push(
        ...found.map((set) => ({
          tyreSetId: set.id,
          reason: 'SELLER_INCOMPLETE' as const,
        })),
      );
      return { mails: [], skipped };
    }

    const now = this.clock.now();
    const due = await this.skipNotNeeded(tenantId, siteId, now, found);
    skipped.push(...due.skipped);
    const context: MailContext = {
      tenantId,
      siteId,
      now,
      sellerName: site.legal_entity.name,
      legalEntityId: site.legal_entity.id,
      bookingUrl: await this.loadBookingUrl(tenantId, siteId),
      locale: await loadTenantDefaultLocale(this.prisma, tenantId),
    };
    const mails: Mail[] = [];
    for (const customerSets of groupByCustomer(due.sets)) {
      const mail = buildMail(context, customerSets);
      if (mail) mails.push(mail);
      else {
        skipped.push(
          ...customerSets.map((set) => ({
            tyreSetId: set.id,
            reason: 'NO_EMAIL' as const,
          })),
        );
      }
    }
    return { mails, skipped };
  }

  /** Drops blocked customers, booked vehicles and recently reminded customers. */
  private async skipNotNeeded(
    tenantId: string,
    siteId: string,
    now: Date,
    sets: ReminderSet[],
  ) {
    const timeZone = await resolveSiteTimeZone(this.prisma, tenantId, siteId);
    const appointments = await loadNextWorkshopOrders(
      this.prisma,
      { tenantId, siteId, notBefore: startOfDayInTimeZone(now, timeZone) },
      sets.map((set) => set.vehicle_id),
    );
    const reminded = await this.loadRecentReminders(tenantId, now, sets);
    const due: ReminderSet[] = [];
    const skipped: TyreSwapReminderSkippedDto[] = [];
    for (const set of sets) {
      const skip = tyreSwapReminderSkip({
        tyreSetId: set.id,
        blockLevel: set.customer.block_level,
        appointmentAt: appointments.get(set.vehicle_id ?? '')?.scheduledStartAt,
        lastRemindedAt: reminded.get(set.customer.id),
      });
      if (skip) skipped.push(skip);
      else due.push(set);
    }
    return { sets: due, skipped };
  }

  /** Latest reminder per customer inside the cooldown, over all of the customer's sets. */
  private async loadRecentReminders(
    tenantId: string,
    now: Date,
    sets: ReminderSet[],
  ): Promise<Map<string, Date>> {
    const rows = await this.prisma.tyreSet.findMany({
      where: {
        tenant_id: tenantId,
        customer_id: { in: [...new Set(sets.map((set) => set.customer.id))] },
        swap_reminded_at: { gte: tyreSwapReminderCooldownStart(now) },
      },
      select: { customer_id: true, swap_reminded_at: true },
      orderBy: { swap_reminded_at: 'asc' },
    });
    return new Map(
      rows.flatMap((row) =>
        row.swap_reminded_at
          ? [[row.customer_id, row.swap_reminded_at] as const]
          : [],
      ),
    );
  }

  /** Booking page of the site with the tyre change type preselected; null without online booking. */
  private async loadBookingUrl(
    tenantId: string,
    siteId: string,
  ): Promise<string | null> {
    const [tenant, settings, type] = await Promise.all([
      this.prisma.tenant.findFirst({
        where: { id: tenantId },
        select: { online_booking_enabled: true },
      }),
      this.prisma.workshopOnlineBookingSettings.findFirst({
        where: { tenant_id: tenantId, site_id: siteId },
        select: { public_slug: true },
      }),
      this.prisma.workshopAppointmentType.findFirst({
        where: {
          tenant_id: tenantId,
          seed_key: TYRE_CHANGE_SEED_KEY,
          is_active: true,
          is_online_bookable: true,
        },
        select: { id: true },
      }),
    ]);
    if (!tenant?.online_booking_enabled || !settings || !type) return null;
    return buildTyreSwapBookingUrl({
      origin: process.env.FRONTEND_URL?.trim() || 'http://localhost:5173',
      publicSlug: settings.public_slug,
      appointmentTypeId: type.id,
    });
  }
}

function groupByCustomer(sets: ReminderSet[]): ReminderSet[][] {
  const groups = new Map<string, ReminderSet[]>();
  for (const set of sets) {
    const group = groups.get(set.customer.id);
    if (group) group.push(set);
    else groups.set(set.customer.id, [set]);
  }
  return [...groups.values()];
}

/** Null when the customer has no address to send to. */
function buildMail(context: MailContext, sets: ReminderSet[]): Mail | null {
  const [first] = sets;
  const draft = buildTyreSwapReminderDraft({
    customer: first.customer,
    tyreSets: sets.map((set) => ({
      label: set.label,
      vehiclePlate: set.vehicle?.plate ?? null,
    })),
    sellerName: context.sellerName,
    bookingUrl: context.bookingUrl,
    tenantDefaultLocale: context.locale,
  });
  if (!draft) return null;
  const { tenantId, legalEntityId } = context;
  const customerId = first.customer.id;
  const setIds = sets.map((set) => set.id);
  return {
    setIds,
    draft,
    input: {
      tenantId,
      eventType: NotificationEventType.TYRE_SWAP_REMINDER,
      occurrenceId: `${customerId}:${context.now.toISOString().slice(0, 10)}`,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${customerId}`,
      sourceEntityType: 'TyreSet',
      sourceEntityId: first.id,
      consentPurpose: 'SERVICE_REMINDER',
      controllerLegalEntityId: legalEntityId,
      email: draft,
      marketingUnsubscribe: {
        customerId,
        controllerLegalEntityId: legalEntityId,
        channel: 'EMAIL',
        contactFingerprint: fingerprintContactAddress(
          tenantId,
          'EMAIL',
          normalizeContactAddress('EMAIL', draft.recipientEmail),
        ),
      },
      payload: {
        customer_id: customerId,
        tyre_set_id: first.id,
        tyre_set_ids: setIds,
      },
    },
  };
}

function skipAll(
  mail: Mail,
  reason: TyreSwapReminderSkipReason,
  date?: string,
): TyreSwapReminderSkippedDto[] {
  return mail.setIds.map((tyreSetId) => ({
    tyreSetId,
    reason,
    ...(date ? { date } : {}),
  }));
}

function inRequestOrder(
  ids: string[],
  skipped: TyreSwapReminderSkippedDto[],
): TyreSwapReminderSkippedDto[] {
  const position = new Map(ids.map((id, index) => [id, index]));
  return [...skipped].sort(
    (a, b) => position.get(a.tyreSetId)! - position.get(b.tyreSetId)!,
  );
}

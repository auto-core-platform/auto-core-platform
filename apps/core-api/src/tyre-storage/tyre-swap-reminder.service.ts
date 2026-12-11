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
  TyreSwapReminderSkipReason,
} from './dto/tyre-swap-reminder.dto.js';
import { assertTyreStorageWrite } from './tyre-storage-access.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import {
  buildTyreSwapBookingUrl,
  buildTyreSwapReminderDraft,
} from './tyre-swap-reminder.draft.js';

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
    },
  },
  vehicle: { select: { plate: true } },
} satisfies Prisma.TyreSetSelect;

type Candidate =
  | {
      status: 'ready';
      setId: string;
      input: EnqueueNotificationInput;
      draft: EmailDraft;
    }
  | { status: 'skipped'; setId: string; reason: TyreSwapReminderSkipReason };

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
    const candidates = await this.loadCandidates(dto.tyreSetIds);
    const checked = await this.prisma.$transaction(
      (tx) => this.applyConsent(tx, candidates),
      { timeout: TX_TIMEOUT_MS },
    );
    const ready = checked.filter((c) => c.status === 'ready');
    return {
      sendableIds: ready.map((c) => c.setId),
      skipped: skippedOf(checked),
      sample: ready.length
        ? { subject: ready[0].draft.subject, text: ready[0].draft.text }
        : null,
    };
  }

  async send(
    dto: TyreSwapReminderRequestDto,
  ): Promise<TyreSwapReminderSendResponseDto> {
    const candidates = await this.loadCandidates(dto.tyreSetIds);
    const now = this.clock.now();
    const sentIds: string[] = [];
    const skipped = skippedOf(candidates);
    const outboxIds: string[] = [];
    const tenantId = await this.tenantContext.getTenantId();
    for (const candidate of candidates) {
      if (candidate.status !== 'ready') continue;
      const enqueued = await this.prisma.$transaction(
        async (tx) => {
          const result = await this.outbox.enqueueInTx(
            tx,
            candidate.input,
            now,
          );
          if (result.blocked) return null;
          await tx.tyreSet.updateMany({
            where: { id: candidate.setId, tenant_id: tenantId },
            data: { swap_reminded_at: now },
          });
          return { id: result.id, created: result.created };
        },
        { timeout: TX_TIMEOUT_MS },
      );
      if (enqueued === null) {
        skipped.push({ tyreSetId: candidate.setId, reason: 'NO_CONSENT' });
        continue;
      }
      sentIds.push(candidate.setId);
      if (enqueued.created) outboxIds.push(enqueued.id);
    }
    for (const id of outboxIds) {
      await wakeUpAfterCommit(this.wakeUps, id, tenantId);
    }
    return { sentIds, skipped };
  }

  private async applyConsent(
    tx: Prisma.TransactionClient,
    candidates: Candidate[],
  ): Promise<Candidate[]> {
    const checked: Candidate[] = [];
    for (const candidate of candidates) {
      if (candidate.status !== 'ready') {
        checked.push(candidate);
        continue;
      }
      const decision = await evaluateOutboxContactPermission(
        tx,
        candidate.input,
      );
      checked.push(
        decision.action === 'allow'
          ? candidate
          : { status: 'skipped', setId: candidate.setId, reason: 'NO_CONSENT' },
      );
    }
    return checked;
  }

  /** Loads the requested sets of the active site and renders each customer's message; never writes. */
  private async loadCandidates(ids: string[]): Promise<Candidate[]> {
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
    const sellerReady = !!site?.legal_entity.name?.trim();
    const bookingUrl = await this.loadBookingUrl(tenantId, siteId);
    const locale = await loadTenantDefaultLocale(this.prisma, tenantId);
    const occurrenceDay = this.clock.now().toISOString().slice(0, 10);
    const byId = new Map(sets.map((set) => [set.id, set]));
    return ids.map((id): Candidate => {
      const set = byId.get(id);
      if (!set)
        return { status: 'skipped', setId: id, reason: 'NOT_AVAILABLE' };
      if (!site || !sellerReady) {
        return { status: 'skipped', setId: id, reason: 'SELLER_INCOMPLETE' };
      }
      const draft = buildTyreSwapReminderDraft({
        customer: set.customer,
        tyreSetLabel: set.label,
        vehiclePlate: set.vehicle?.plate ?? null,
        sellerName: site.legal_entity.name,
        bookingUrl,
        tenantDefaultLocale: locale,
      });
      if (!draft) return { status: 'skipped', setId: id, reason: 'NO_EMAIL' };
      return {
        status: 'ready',
        setId: id,
        draft,
        input: {
          tenantId,
          eventType: NotificationEventType.TYRE_SWAP_REMINDER,
          occurrenceId: `${id}:${occurrenceDay}`,
          channel: NotificationChannel.EMAIL,
          recipientKind: NotificationRecipientKind.CUSTOMER,
          recipientKey: `customer:${set.customer.id}`,
          sourceEntityType: 'TyreSet',
          sourceEntityId: id,
          consentPurpose: 'SERVICE_REMINDER',
          controllerLegalEntityId: site.legal_entity.id,
          email: draft,
          marketingUnsubscribe: {
            customerId: set.customer.id,
            controllerLegalEntityId: site.legal_entity.id,
            channel: 'EMAIL',
            contactFingerprint: fingerprintContactAddress(
              tenantId,
              'EMAIL',
              normalizeContactAddress('EMAIL', draft.recipientEmail),
            ),
          },
          payload: { customer_id: set.customer.id, tyre_set_id: id },
        },
      };
    });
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

function skippedOf(candidates: Candidate[]) {
  return candidates.flatMap((c) =>
    c.status === 'skipped' ? [{ tyreSetId: c.setId, reason: c.reason }] : [],
  );
}

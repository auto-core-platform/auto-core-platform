import { Injectable, Logger } from '@nestjs/common';
import {
  NotificationEventType,
  PushDeviceRevokedReason,
  type DisplayLanguage,
  type Prisma,
  type WorkshopOrderStatus,
} from '@prisma/client';
import { DEFAULT_DISPLAY_LANGUAGE } from '../common/i18n/display-language.js';
import { resolveUserLanguage } from '../common/i18n/locale-resolution.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { effectivePushEvents } from './push-effective-events.js';
import {
  buildPushDigestMessage,
  buildPushMessage,
  type PushData,
  type StockTransferRef,
} from './push-message.js';
import {
  PushMessagingGateway,
  type PushSendOutcome,
} from './push-messaging.gateway.js';
import { claimHeldRows, isSettled } from './push-quiet-digest.js';
import { isInQuietHours, quietHoursEnd } from './push-quiet-hours.js';
import {
  isPushEnabled,
  PUSH_OPERATIONAL_EVENT_TYPES,
  PUSH_STALE_MS,
} from './push.constants.js';

/** The part of a claimed outbox row the push sender needs. */
export interface PushOutboxRow {
  outboxId: string;
  tenantId: string;
  eventType: NotificationEventType;
  recipientUserId: string | null;
  workshopOrderId: string | null;
  payload: Prisma.JsonValue | null;
  createdAt: Date;
}

/** Why a row was not sent. Stored as `suppressed_reason` (ADR-0033 §2). */
export type PushSuppressedReason =
  | 'PUSH_DISABLED'
  | 'STALE'
  | 'RECIPIENT_NOT_ELIGIBLE'
  | 'EVENT_NOT_ENABLED'
  | 'NOTHING_OPEN'
  | 'NO_DEVICE';

export type PushDeliveryOutcome =
  | { kind: 'accepted'; acceptedDevices: number }
  | { kind: 'suppressed'; reason: PushSuppressedReason }
  /** Quiet hours: the row goes into the digest that is due at `until`. */
  | { kind: 'held'; until: Date; timeZone: string }
  /** A digest that is due while the user is quiet (again): it waits until `until`. */
  | { kind: 'deferred'; until: Date }
  | { kind: 'failed'; code: string; message: string }
  | { kind: 'retry'; code: string; message: string };

const DEFAULT_TIME_ZONE = 'Europe/Vienna';

interface PushOrder {
  siteId: string | null;
  orderNumber: string | null;
  siteTimeZone: string | null;
  status: WorkshopOrderStatus | null;
}

type PushPreferenceRow = Awaited<
  ReturnType<PrismaService['pushPreference']['findFirst']>
>;

/**
 * Sends one PUSH outbox row to every active device of its recipient, inside the worker request (ADR-0033 §2). It
 * decides at send time, not at write time: the kill switch, the 1 hour staleness cut-off, whether the recipient is
 * still an active member (and of the order's site), their event choice and their quiet hours. The caller maps the
 * outcome onto the row; this class never writes the row it sends (a digest does mark the held rows it takes).
 */
@Injectable()
export class PushDeliveryService {
  private readonly logger = new Logger(PushDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly gateway: PushMessagingGateway,
  ) {}

  async deliver(
    row: PushOutboxRow,
    now: Date = new Date(),
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<PushDeliveryOutcome> {
    const checked = precheck(row, now, env);
    if ('kind' in checked) return checked;
    const userId = checked.recipientUserId;
    if (row.eventType === NotificationEventType.PUSH_QUIET_DIGEST) {
      return this.deliverDigest(row, userId, now);
    }

    const gate = await this.checkRecipient(row, userId, now);
    if ('kind' in gate) return gate;
    const order = gate.order;

    return this.send(row.tenantId, userId, (locale) =>
      buildPushMessage({
        eventType: row.eventType,
        locale,
        orderId: row.workshopOrderId,
        orderNumber: order?.orderNumber ?? null,
        tenantId: row.tenantId,
        siteId: order?.siteId ?? null,
        decision: readDecision(row.payload),
        taskId: readTaskId(row.payload),
        transfer: readTransfer(row.payload),
      }),
    );
  }

  /**
   * The one message for what the user's quiet hours held back (AUT-3505): only what is still switched on, visible to
   * the user and not settled. A single open message goes out as itself, several as a count per event.
   */
  private async deliverDigest(
    row: PushOutboxRow,
    userId: string,
    now: Date,
  ): Promise<PushDeliveryOutcome> {
    if (!(await this.resolveAccess(row, userId))) {
      return { kind: 'suppressed', reason: 'RECIPIENT_NOT_ELIGIBLE' };
    }
    const preference = await this.preferenceOf(row.tenantId, userId);
    const timeZone = readTimeZone(row.payload);
    const until = quietUntil(preference, timeZone, now);
    if (until) return { kind: 'deferred', until };

    const open = await this.openHeldMessages(row, userId, preference, now);
    if (open.length === 0) {
      return { kind: 'suppressed', reason: 'NOTHING_OPEN' };
    }
    return this.send(row.tenantId, userId, (locale) =>
      open.length === 1
        ? buildPushMessage({ ...open[0], locale })
        : buildPushDigestMessage({
            locale,
            tenantId: row.tenantId,
            eventTypes: open.map((message) => message.eventType),
          }),
    );
  }

  /** The held messages still worth telling, one per event and record; every finding answer counts by itself. */
  private async openHeldMessages(
    row: PushOutboxRow,
    userId: string,
    preference: PushPreferenceRow,
    now: Date,
  ) {
    const { tenantId, outboxId } = row;
    const held = await claimHeldRows(
      this.prisma,
      { outboxId, tenantId, userId },
      now,
    );
    const enabled = await this.enabledEvents(tenantId, userId, preference);
    const unique = new Map(
      held
        .filter((entry) => enabled.includes(entry.event_type))
        .map((entry) => [digestKey(entry), entry]),
    );
    const open = [];
    for (const entry of unique.values()) {
      const access = await this.resolveAccess(
        {
          ...row,
          workshopOrderId: entry.workshop_order_id,
          payload: entry.payload,
        },
        userId,
      );
      if (
        !access ||
        (await isSettled(this.prisma, {
          tenantId,
          eventType: entry.event_type,
          sourceEntityId: entry.source_entity_id,
          orderStatus: access.order?.status ?? null,
        }))
      ) {
        continue;
      }
      open.push({
        tenantId,
        eventType: entry.event_type,
        orderId: entry.workshop_order_id,
        orderNumber: access.order?.orderNumber ?? null,
        siteId: access.order?.siteId ?? null,
        decision: readDecision(entry.payload),
        taskId: readTaskId(entry.payload),
        transfer: readTransfer(entry.payload),
      });
    }
    return open;
  }

  /** Sends one message to every active device of the user. */
  private async send(
    tenantId: string,
    userId: string,
    build: (locale: DisplayLanguage) => PushData | null,
  ): Promise<PushDeliveryOutcome> {
    const devices = await this.prisma.pushDevice.findMany({
      where: {
        tenant_id: tenantId,
        user_id: userId,
        revoked_at: null,
      },
      select: { id: true, fcm_token: true },
    });
    if (devices.length === 0) {
      return { kind: 'suppressed', reason: 'NO_DEVICE' };
    }

    const message = build(await this.recipientLocale(tenantId, userId));
    if (!message) {
      return {
        kind: 'failed',
        code: 'EVENT_NOT_PUSHABLE',
        message: 'This event has no push message',
      };
    }

    SideEffectGuard.assertAllowed('PUSH');
    const outcomes = await this.gateway.sendEach(
      devices.map((device) => ({
        deviceId: device.id,
        token: device.fcm_token,
      })),
      message,
    );

    return this.settle(tenantId, outcomes);
  }

  /** Whether the recipient may get this push now: still a member (of the order's site), event on, outside quiet hours. */
  private async checkRecipient(
    row: PushOutboxRow,
    userId: string,
    now: Date,
  ): Promise<PushDeliveryOutcome | { order: PushOrder | null }> {
    const access = await this.resolveAccess(row, userId);
    if (!access) {
      return { kind: 'suppressed', reason: 'RECIPIENT_NOT_ELIGIBLE' };
    }
    if (
      row.eventType === NotificationEventType.PUSH_TEST ||
      PUSH_OPERATIONAL_EVENT_TYPES.includes(row.eventType)
    ) {
      return access;
    }
    return (
      (await this.blockedByPreference(row, userId, access.order, now)) ?? access
    );
  }

  /** The user's events (own choice, else role default) and quiet hours (not applied to the test push). */
  private async blockedByPreference(
    row: PushOutboxRow,
    userId: string,
    order: PushOrder | null,
    now: Date,
  ): Promise<PushDeliveryOutcome | null> {
    const preference = await this.preferenceOf(row.tenantId, userId);
    const enabled = await this.enabledEvents(row.tenantId, userId, preference);
    if (!enabled.includes(row.eventType)) {
      return { kind: 'suppressed', reason: 'EVENT_NOT_ENABLED' };
    }
    const timeZone = order?.siteTimeZone ?? DEFAULT_TIME_ZONE;
    const until = quietUntil(preference, timeZone, now);
    return until ? { kind: 'held', until, timeZone } : null;
  }

  private preferenceOf(
    tenantId: string,
    userId: string,
  ): Promise<PushPreferenceRow> {
    return this.prisma.pushPreference.findFirst({
      where: { tenant_id: tenantId, user_id: userId },
    });
  }

  /** What is switched on for the recipient now; the role default is only read without a personal choice. */
  private async enabledEvents(
    tenantId: string,
    userId: string,
    preference: Parameters<typeof effectivePushEvents>[0],
  ): Promise<NotificationEventType[]> {
    const roleDefault = preference?.customized
      ? null
      : await this.roleDefaultEvents(tenantId, userId);
    return effectivePushEvents(preference, roleDefault);
  }

  /** The tenant default of the recipient's employee role, or null without an employee or a default. */
  private async roleDefaultEvents(
    tenantId: string,
    userId: string,
  ): Promise<NotificationEventType[] | null> {
    const employee = await this.prisma.employee.findFirst({
      where: { tenant_id: tenantId, user_id: userId, is_active: true },
      select: { role: true },
    });
    if (!employee) return null;
    const roleDefault = await this.prisma.pushRoleDefault.findFirst({
      where: { tenant_id: tenantId, role: employee.role },
      select: { enabled_events: true },
    });
    return roleDefault?.enabled_events ?? null;
  }

  /**
   * Combines the per-device results of one send. Accepted wins; otherwise a transient failure retries; otherwise a
   * rejected message fails the row; otherwise every device was dead (ADR-0033 §2).
   */
  private async settle(
    tenantId: string,
    outcomes: PushSendOutcome[],
  ): Promise<PushDeliveryOutcome> {
    const accepted = outcomes.filter((outcome) => outcome.ok).length;
    // INVALID_ARGUMENT can mean a bad message as well as a bad token. It condemns a device only when the same message
    // reached another device, which proves the message is valid (ADR-0033 §2).
    const dead = outcomes.flatMap((outcome) =>
      !outcome.ok &&
      (outcome.kind === 'unregistered' ||
        (outcome.kind === 'invalid-argument' && accepted > 0))
        ? [outcome.deviceId]
        : [],
    );
    if (dead.length > 0) {
      await this.revokeDevices(tenantId, dead);
    }

    if (accepted > 0) {
      return { kind: 'accepted', acceptedDevices: accepted };
    }
    const transient = outcomes.find(
      (outcome) => !outcome.ok && outcome.kind === 'transient',
    );
    if (transient && !transient.ok) {
      return {
        kind: 'retry',
        code: 'PUSH_PROVIDER_UNAVAILABLE',
        message: `The push provider did not accept the message (${transient.code})`,
      };
    }
    if (outcomes.some((o) => !o.ok && o.kind === 'invalid-argument')) {
      return {
        kind: 'failed',
        code: 'PUSH_MESSAGE_REJECTED',
        message: 'The push provider rejected the message as invalid',
      };
    }
    // Every device was dead and is revoked now: there is nobody left to notify.
    return { kind: 'suppressed', reason: 'NO_DEVICE' };
  }

  /**
   * Whether the recipient is still an active member of an active tenant and, for an order, of the order's site
   * (ADR-0033 §3, checked again at send). The order is read inside the recipient's own sites, so a user who left the
   * site can neither receive its push nor cause its order to be read.
   */
  private async resolveAccess(
    row: PushOutboxRow,
    recipientUserId: string,
  ): Promise<{ order: PushOrder | null } | null> {
    const { tenantId, workshopOrderId } = row;
    const member = await this.systemPrisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        user_id: recipientUserId,
        is_active: true,
        tenant: { is_active: true },
      },
      select: { id: true },
    });
    if (!member) return null;
    if (!workshopOrderId) return this.accessWithoutOrder(row, recipientUserId);

    const memberships = await this.systemPrisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: recipientUserId,
        is_active: true,
        site: { is_active: true },
      },
      select: { site: { select: { id: true, timezone: true } } },
    });
    const siteIds = memberships.map((membership) => membership.site.id);
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: tenantId,
        site_id: { in: siteIds },
      },
      select: { order_number: true, site_id: true, status: true },
    });
    if (!order) return null;
    const site = memberships.find(
      (membership) => membership.site.id === order.site_id,
    )?.site;
    return {
      order: {
        siteId: order.site_id ?? null,
        orderNumber: order.order_number ?? null,
        siteTimeZone: site?.timezone ?? null,
        status: order.status ?? null,
      },
    };
  }

  /** A stock transfer push (AUT-3555) is only for someone who still works at the site it was written for. */
  private async accessWithoutOrder(
    row: PushOutboxRow,
    userId: string,
  ): Promise<{ order: null } | null> {
    const transfer = readTransfer(row.payload);
    if (!transfer) return { order: null };
    const membership = await this.systemPrisma.siteMembership.findFirst({
      where: {
        tenant_id: row.tenantId,
        user_id: userId,
        site_id: transfer.siteId,
        is_active: true,
        site: { is_active: true },
      },
      select: { id: true },
    });
    return membership ? { order: null } : null;
  }

  private async recipientLocale(
    tenantId: string,
    userId: string,
  ): Promise<DisplayLanguage> {
    const [user, tenant] = await Promise.all([
      this.systemPrisma.user.findFirst({
        where: { id: userId },
        select: { locale: true },
      }),
      this.systemPrisma.tenant.findFirst({
        where: { id: tenantId },
        select: { default_locale: true },
      }),
    ]);
    return resolveUserLanguage(
      user?.locale,
      tenant?.default_locale ?? DEFAULT_DISPLAY_LANGUAGE,
    );
  }

  /**
   * Maintenance after a send. A failed write is logged and left to the next send or the cleanup job: the outcome of
   * the send itself, in particular an accepted message, must never depend on it.
   */
  private async revokeDevices(
    tenantId: string,
    deviceIds: string[],
  ): Promise<void> {
    try {
      const result = await this.prisma.pushDevice.updateMany({
        where: { tenant_id: tenantId, id: { in: deviceIds }, revoked_at: null },
        data: {
          revoked_at: new Date(),
          revoked_reason: PushDeviceRevokedReason.UNREGISTERED,
        },
      });
      this.logger.log(`Revoked ${result.count} unregistered push devices`);
    } catch (cause) {
      this.logger.warn(
        `Could not revoke ${deviceIds.length} unregistered push devices: ${cause instanceof Error ? cause.name : 'unknown error'}`,
      );
    }
  }
}

/** What can be decided from the row alone: the kill switch, a missing recipient and a stale push. */
function precheck(
  row: PushOutboxRow,
  now: Date,
  env: NodeJS.ProcessEnv,
): PushDeliveryOutcome | { recipientUserId: string } {
  if (!isPushEnabled(env)) {
    return { kind: 'suppressed', reason: 'PUSH_DISABLED' };
  }
  if (!row.recipientUserId) {
    return {
      kind: 'failed',
      code: 'RECIPIENT_MISSING',
      message: 'The outbox row has no recipient user',
    };
  }
  // A digest is queued hours ahead on purpose; only the sweep's sending window limits it.
  if (
    row.eventType !== NotificationEventType.PUSH_QUIET_DIGEST &&
    now.getTime() - row.createdAt.getTime() > PUSH_STALE_MS
  ) {
    return { kind: 'suppressed', reason: 'STALE' };
  }
  return { recipientUserId: row.recipientUserId };
}

/**
 * Held rows with the same key are told once. The record of a finding answer is its task, which can hold several
 * findings with their own answers, so those rows are never merged.
 */
function digestKey(entry: {
  id: string;
  event_type: NotificationEventType;
  source_entity_id: string | null;
}): string {
  const record =
    entry.event_type === NotificationEventType.WORKSHOP_FINDING_DECIDED
      ? entry.id
      : (entry.source_entity_id ?? entry.id);
  return `${entry.event_type}:${record}`;
}

/** The end of the running quiet hours, or null outside them. Role defaults have none of their own. */
function quietUntil(
  preference: PushPreferenceRow,
  timeZone: string,
  now: Date,
): Date | null {
  const start = preference?.quiet_start_min ?? null;
  const end = preference?.quiet_end_min ?? null;
  return end !== null && isInQuietHours(now, timeZone, start, end)
    ? quietHoursEnd(now, timeZone, end)
    : null;
}

function readTimeZone(payload: unknown): string {
  const timeZone = (payload as { timeZone?: unknown } | null)?.timeZone;
  return typeof timeZone === 'string' ? timeZone : DEFAULT_TIME_ZONE;
}

function readDecision(
  payload: Prisma.JsonValue | null,
): 'APPROVED' | 'DECLINED' | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const decision = (payload as Record<string, unknown>).decision;
  return decision === 'APPROVED' || decision === 'DECLINED' ? decision : null;
}

function readTransfer(payload: unknown): StockTransferRef | null {
  const { transferId, transferNumber, siteId } = (payload ?? {}) as Record<
    string,
    unknown
  >;
  return typeof transferId === 'string' &&
    typeof transferNumber === 'string' &&
    typeof siteId === 'string'
    ? { id: transferId, number: transferNumber, siteId }
    : null;
}

function readTaskId(payload: unknown): string | null {
  const taskId = (payload as { taskId?: unknown } | null)?.taskId;
  return typeof taskId === 'string' ? taskId : null;
}

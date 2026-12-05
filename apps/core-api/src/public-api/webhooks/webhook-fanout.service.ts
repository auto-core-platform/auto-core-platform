import { Inject, Injectable } from '@nestjs/common';
import type { DomainEvent, WebhookEndpoint } from '@prisma/client';
import { WEBHOOK_CLOCK, type WebhookClock } from './webhook-clock.js';
import { RequestContextService } from '../../common/services/request-context.service.js';
import { queryVisibleDomainEvents } from '../../domain-event-store/domain-event-visibility.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { webhookEventTypeMatches } from './webhook-delivery.policy.js';

export const WEBHOOK_FANOUT_CONSUMER_KEY = 'webhook_fanout.v1';
export const WEBHOOK_FANOUT_BATCH_SIZE = 100;

type FanOutEndpoint = Pick<
  WebhookEndpoint,
  'id' | 'event_types' | 'start_sequence'
>;

/**
 * Turns committed domain events into one `WebhookDelivery` per non-revoked, matching endpoint (a disabled one only queues them; the dispatcher sends after `enable`) (AUT-1157). It
 * reads events in `(sequence, id)` order after a per-tenant cursor, so delivery rows are created in event
 * order. The cursor advances in the same transaction as the rows; the unique key keeps a re-run idempotent.
 * With the `public_api_write` tenant flag off no row is created: the cursor still moves, so events from the
 * off period are not sent later (an operator can replay them).
 */
@Injectable()
export class WebhookFanoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    @Inject(WEBHOOK_CLOCK) private readonly clock: WebhookClock,
  ) {}

  /** Processes one batch. Returns the number of delivery rows created. */
  fanOutTenant(tenantId: string): Promise<number> {
    return this.requestContext.runAsWorker(
      tenantId,
      () => this.fanOutBatch(tenantId),
      { workerId: 'webhook-fanout', serviceJobPolicy: 'webhook-fanout' },
    );
  }

  private async fanOutBatch(tenantId: string): Promise<number> {
    if (!(await this.hasLiveEndpoint(tenantId))) {
      return 0;
    }
    const cursor = await this.loadCursor(tenantId);
    const events = await queryVisibleDomainEvents(
      {
        tenantId,
        serviceJobPolicy: 'webhook-fanout',
        afterSequence: cursor,
        limit: WEBHOOK_FANOUT_BATCH_SIZE,
      },
      this.prisma.pool,
    );
    if (events.length === 0) {
      return 0;
    }

    const flagOn = await this.isFlagOn(tenantId);
    const endpoints = flagOn ? await this.loadEndpoints(tenantId) : [];
    const rows = events.flatMap((event) =>
      endpoints
        .filter((endpoint) => isTarget(endpoint, event))
        .map((endpoint) => ({
          tenant_id: tenantId,
          endpoint_id: endpoint.id,
          domain_event_id: event.id,
          event_sequence: event.sequence,
          event_type: event.event_type,
          next_attempt_at: this.clock.now(),
        })),
    );
    const last = events[events.length - 1];
    return this.prisma.$transaction(async (tx) => {
      const created =
        rows.length === 0
          ? { count: 0 }
          : await tx.webhookDelivery.createMany({
              data: rows,
              skipDuplicates: true,
            });
      await tx.domainEventConsumerProgress.updateMany({
        where: {
          tenant_id: tenantId,
          consumer_key: WEBHOOK_FANOUT_CONSUMER_KEY,
          cursor_sequence: { lt: last.sequence },
        },
        data: { cursor_sequence: last.sequence, cursor_event_id: last.id },
      });
      return created.count;
    });
  }

  private async loadCursor(tenantId: string): Promise<bigint> {
    const key = {
      tenant_id_consumer_key: {
        tenant_id: tenantId,
        consumer_key: WEBHOOK_FANOUT_CONSUMER_KEY,
      },
    };
    const existing = await this.prisma.domainEventConsumerProgress.findFirst({
      where: {
        tenant_id: tenantId,
        consumer_key: WEBHOOK_FANOUT_CONSUMER_KEY,
      },
    });
    if (existing) {
      return existing.cursor_sequence;
    }
    const created = await this.prisma.domainEventConsumerProgress.upsert({
      where: key,
      create: {
        tenant_id: tenantId,
        consumer_key: WEBHOOK_FANOUT_CONSUMER_KEY,
        cursor_sequence: await this.initialSequence(tenantId),
      },
      update: {},
    });
    return created.cursor_sequence;
  }

  private async hasLiveEndpoint(tenantId: string): Promise<boolean> {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({
      where: { tenant_id: tenantId, revoked_at: null },
      select: { id: true },
    });
    return endpoint !== null;
  }

  /** A first run starts at the oldest start of the tenant's endpoints: earlier events match none of them. */
  private async initialSequence(tenantId: string): Promise<bigint> {
    const oldest = await this.prisma.webhookEndpoint.aggregate({
      where: { tenant_id: tenantId, revoked_at: null },
      _min: { start_sequence: true },
    });
    return oldest._min.start_sequence ?? BigInt(0);
  }

  private async isFlagOn(tenantId: string): Promise<boolean> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { public_api_write_enabled: true },
    });
    return tenant?.public_api_write_enabled === true;
  }

  private loadEndpoints(tenantId: string): Promise<FanOutEndpoint[]> {
    return this.prisma.webhookEndpoint.findMany({
      where: { tenant_id: tenantId, revoked_at: null },
      select: { id: true, event_types: true, start_sequence: true },
    });
  }
}

/** An endpoint only receives events committed after it was created; earlier ones are reachable through replay. */
function isTarget(endpoint: FanOutEndpoint, event: DomainEvent): boolean {
  return (
    event.sequence > endpoint.start_sequence &&
    webhookEventTypeMatches(endpoint.event_types, event.event_type)
  );
}

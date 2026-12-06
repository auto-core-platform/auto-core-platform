import type { DomainEvent } from '@prisma/client';

/**
 * Standard Webhooks body of one delivery (ADR-0042 section 8). `sequence` is a string: it is a platform-wide
 * counter, so receivers order by it and must not infer missing events from gaps. Ids only, no contact data.
 */
export function buildWebhookDeliveryBody(event: DomainEvent): string {
  return JSON.stringify({
    type: event.event_type,
    id: event.id,
    sequence: event.sequence.toString(),
    occurred_at: event.occurred_at.toISOString(),
    data: {
      entity_id: event.entity_id,
      site_id: event.site_id,
      schema_version: event.schema_version,
      payload: event.payload ?? {},
    },
  });
}

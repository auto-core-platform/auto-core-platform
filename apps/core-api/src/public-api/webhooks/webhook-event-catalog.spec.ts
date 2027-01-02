import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_EVENT_TYPES,
  unknownWebhookEventTypes,
} from './webhook-event-catalog.js';

describe('unknownWebhookEventTypes', () => {
  it('lists every domain event type', () => {
    expect(WEBHOOK_EVENT_TYPES).toEqual([
      'workshop_order.scheduled.v1',
      'workshop_estimate.decided.v1',
      'workshop_order.ready.v1',
      'workshop_order.status_changed.v1',
      'workshop_order.rescheduled.v1',
      'workshop_order.cancelled.v1',
      'signature_request.status_changed.v1',
      'customer_privacy_declaration.signed.v1',
    ]);
  });

  it('accepts known types and wildcards over known prefixes', () => {
    expect(
      unknownWebhookEventTypes([
        'workshop_order.ready.v1',
        'workshop_order.*',
        '*',
      ]),
    ).toEqual([]);
  });

  it('flags typos, invented types and wildcards without a match', () => {
    expect(
      unknownWebhookEventTypes([
        'apointment.created',
        'appointment.created',
        'workshop_order.ready',
        'invoice.*',
        'workshop_order.ready.v1',
      ]),
    ).toEqual([
      'apointment.created',
      'appointment.created',
      'workshop_order.ready',
      'invoice.*',
    ]);
  });
});

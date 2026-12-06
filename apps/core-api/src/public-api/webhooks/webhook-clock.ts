/** Clock of the webhook runner. Read at every use, so a long run never signs or schedules with a stale time. */
export type WebhookClock = { now(): Date };

export const WEBHOOK_CLOCK = Symbol('WEBHOOK_CLOCK');

export const systemWebhookClock: WebhookClock = { now: () => new Date() };

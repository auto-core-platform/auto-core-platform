import { NotificationEventType, type DisplayLanguage } from '@prisma/client';
import { PUSH_OPERATIONAL_EVENT_TYPES } from './push.constants.js';

/**
 * What a device receives (ADR-0033 §6). Only these keys ever leave the server, and none of them carries customer data:
 * a generic localized title and body, the event, the order id for the deep link and a tag for collapsing.
 */
export const PUSH_DATA_KEYS = [
  'title',
  'body',
  'eventType',
  'orderId',
  'url',
  'tag',
] as const;

export type PushData = Partial<Record<(typeof PUSH_DATA_KEYS)[number], string>>;

export interface PushMessageInput {
  eventType: NotificationEventType;
  locale: DisplayLanguage;
  orderId: string | null;
  orderNumber: string | null;
  /** Tenant and site of the order. They go into the link as routing hints; the app still switches through its authorized flow. */
  tenantId: string;
  siteId: string | null;
  /** From the outbox payload of CUSTOMER_ESTIMATE_DECIDED: the title says approved or declined. */
  decision: 'APPROVED' | 'DECLINED' | null;
  /** From the outbox payload of WORKSHOP_FINDING_DECIDED: the link opens this task. */
  taskId?: string | null;
}

interface Texts {
  title: string;
  /** `{order}` is replaced with "Auftrag WO-1" / "Order WO-1", or the text for no order. */
  body: string;
}

const TEXTS: Record<DisplayLanguage, Record<string, Texts>> = {
  de: {
    estimateDecided: {
      title: 'Kostenvoranschlag entschieden',
      body: '{order}',
    },
    estimateApproved: {
      title: 'Kostenvoranschlag freigegeben',
      body: '{order}',
    },
    estimateDeclined: {
      title: 'Kostenvoranschlag abgelehnt',
      body: '{order}',
    },
    waitingCustomer: { title: 'Wartet auf den Kunden', body: '{order}' },
    orderReady: { title: 'Auftrag fertig', body: '{order}' },
    partRequested: { title: 'Teil angefordert', body: '{order}' },
    partsReady: { title: 'Teile bereit', body: '{order}' },
    findingAccepted: { title: 'Befund übernommen', body: '{order}' },
    findingRejected: { title: 'Befund abgelehnt', body: '{order}' },
    autosignPaused: {
      title: 'autosign-Verbindung unterbrochen',
      body: 'Zugangsdaten oder Verbindung prüfen.',
    },
    autosignResumed: {
      title: 'autosign-Verbindung wieder aktiv',
      body: 'Die Signatur-Synchronisation läuft weiter.',
    },
    arrivalFinding: {
      title: 'Fahrzeug nicht auslieferbar',
      body: 'Bei der Ankunftsprüfung gab es einen Befund.',
    },
    test: {
      title: 'Testbenachrichtigung',
      body: 'Push ist auf diesem Gerät aktiv.',
    },
  },
  en: {
    estimateDecided: { title: 'Estimate decided', body: '{order}' },
    estimateApproved: { title: 'Estimate approved', body: '{order}' },
    estimateDeclined: { title: 'Estimate declined', body: '{order}' },
    waitingCustomer: { title: 'Waiting for the customer', body: '{order}' },
    orderReady: { title: 'Order ready', body: '{order}' },
    partRequested: { title: 'Part requested', body: '{order}' },
    partsReady: { title: 'Parts ready', body: '{order}' },
    findingAccepted: { title: 'Finding accepted', body: '{order}' },
    findingRejected: { title: 'Finding rejected', body: '{order}' },
    autosignPaused: {
      title: 'autosign connection paused',
      body: 'Check the credentials or the connection.',
    },
    autosignResumed: {
      title: 'autosign connection active again',
      body: 'Signature sync is running again.',
    },
    arrivalFinding: {
      title: 'Car not deliverable',
      body: 'The arrival check found a problem.',
    },
    test: {
      title: 'Test notification',
      body: 'Push is active on this device.',
    },
  },
};

const ORDER_LABEL: Record<DisplayLanguage, string> = {
  de: 'Auftrag',
  en: 'Order',
};

function findingKey(decision: PushMessageInput['decision']): string {
  return decision === 'DECLINED' ? 'findingRejected' : 'findingAccepted';
}

function textKey(input: PushMessageInput): string | null {
  switch (input.eventType) {
    case NotificationEventType.CUSTOMER_ESTIMATE_DECIDED:
      if (input.decision === 'APPROVED') return 'estimateApproved';
      if (input.decision === 'DECLINED') return 'estimateDeclined';
      return 'estimateDecided';
    case NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER:
      return 'waitingCustomer';
    case NotificationEventType.WORKSHOP_ORDER_READY:
      return 'orderReady';
    case NotificationEventType.WORKSHOP_PART_REQUESTED:
      return 'partRequested';
    case NotificationEventType.WORKSHOP_PARTS_READY:
      return 'partsReady';
    case NotificationEventType.WORKSHOP_FINDING_DECIDED:
      return findingKey(input.decision);
    case NotificationEventType.AUTOSIGN_CONNECTION_PAUSED:
      return 'autosignPaused';
    case NotificationEventType.AUTOSIGN_CONNECTION_RESUMED:
      return 'autosignResumed';
    case NotificationEventType.VEHICLE_ARRIVAL_FINDING:
      return 'arrivalFinding';
    case NotificationEventType.PUSH_TEST:
      return 'test';
    default:
      return null;
  }
}

/** Query parameters of the order link. The app reads them, switches tenant and site through the authorized flow, then drops them. */
export const PUSH_LINK_TENANT_PARAM = 'pushTenant';
export const PUSH_LINK_SITE_PARAM = 'pushSite';

/**
 * `/workshop/orders/{id}` with the tenant and site the order lives in. The detail API only finds an order in the
 * active tenant and site, so a recipient who works in another context needs it. The ids are routing hints, never
 * authorization: the switch is validated by the server against the user's memberships.
 */
function buildOrderLink(
  path: string,
  tenantId: string,
  siteId: string | null,
): string {
  const params = new URLSearchParams({ [PUSH_LINK_TENANT_PARAM]: tenantId });
  if (siteId) params.set(PUSH_LINK_SITE_PARAM, siteId);
  return `${path}?${params.toString()}`;
}

/** The data message for one push, or null for an event that has no push text. */
export function buildPushMessage(input: PushMessageInput): PushData | null {
  const key = textKey(input);
  if (!key) return null;
  const texts = TEXTS[input.locale][key];
  const orderText = input.orderNumber
    ? `${ORDER_LABEL[input.locale]} ${input.orderNumber}`
    : '';
  const data: PushData = {
    title: texts.title,
    body: texts.body.replace('{order}', orderText).trim() || texts.title,
    eventType: input.eventType,
    tag: input.orderId
      ? `${input.eventType}:${input.orderId}`
      : input.eventType,
  };
  if (PUSH_OPERATIONAL_EVENT_TYPES.includes(input.eventType)) {
    data.url = '/settings';
  }
  if (input.eventType === NotificationEventType.VEHICLE_ARRIVAL_FINDING) {
    data.url = '/vehicle-stock/transport-damages';
  }
  if (input.orderId) {
    data.orderId = input.orderId;
    // A mechanic has no access to the order page; their answer is on the task.
    const path =
      input.eventType === NotificationEventType.WORKSHOP_FINDING_DECIDED &&
      input.taskId
        ? `/mechanic/tasks/${input.taskId}`
        : `/workshop/orders/${input.orderId}`;
    data.url = buildOrderLink(path, input.tenantId, input.siteId);
  }
  return data;
}

import { describe, expect, it } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import {
  buildPushDigestMessage,
  buildPushMessage,
  PUSH_DATA_KEYS,
  PUSH_LINK_SITE_PARAM,
  PUSH_LINK_TENANT_PARAM,
  type PushMessageInput,
} from './push-message.js';

const base: PushMessageInput = {
  eventType: NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
  locale: 'de',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0007',
  tenantId: 'tenant-1',
  siteId: 'site-1',
  decision: 'APPROVED',
};

describe('push message', () => {
  it('says approved or declined in the language of the recipient', () => {
    expect(buildPushMessage(base)).toMatchObject({
      title: 'Kostenvoranschlag beauftragt',
      body: 'Auftrag WO-2026-0007',
    });
    expect(
      buildPushMessage({ ...base, locale: 'en', decision: 'DECLINED' }),
    ).toMatchObject({
      title: 'Estimate declined',
      body: 'Order WO-2026-0007',
    });
    expect(buildPushMessage({ ...base, decision: null })).toMatchObject({
      title: 'Kostenvoranschlag entschieden',
    });
  });

  it('links to the order and collapses per event and order', () => {
    const message = buildPushMessage(base);
    expect(message).toMatchObject({
      orderId: 'order-1',
      url: '/workshop/orders/order-1?pushTenant=tenant-1&pushSite=site-1',
      tag: 'CUSTOMER_ESTIMATE_DECIDED:order-1',
    });
  });

  it('carries the tenant and site of the order in the link, so the app can open the order from another context', () => {
    const link = buildPushMessage(base)?.url as string;
    const params = new URL(link, 'https://app.example').searchParams;
    expect(params.get(PUSH_LINK_TENANT_PARAM)).toBe('tenant-1');
    expect(params.get(PUSH_LINK_SITE_PARAM)).toBe('site-1');
    expect(buildPushMessage({ ...base, siteId: null })?.url).toBe(
      '/workshop/orders/order-1?pushTenant=tenant-1',
    );
    expect(
      buildPushMessage({ ...base, tenantId: 'a&b', siteId: 's/1' })?.url,
    ).toBe('/workshop/orders/order-1?pushTenant=a%26b&pushSite=s%2F1');
  });

  it('covers the other v1 events and the test push', () => {
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
        decision: null,
      })?.title,
    ).toBe('Wartet auf den Kunden');
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.WORKSHOP_ORDER_READY,
        locale: 'en',
        decision: null,
      })?.title,
    ).toBe('Order ready');
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
        decision: null,
      })?.title,
    ).toBe('Teil angefordert');
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.WORKSHOP_PARTS_READY,
        decision: null,
      })?.title,
    ).toBe('Teile bereit');
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.PUSH_TEST,
        orderId: null,
        orderNumber: null,
        decision: null,
      }),
    ).toEqual({
      title: 'Testbenachrichtigung',
      body: 'Push ist auf diesem Gerät aktiv.',
      eventType: 'PUSH_TEST',
      tag: 'PUSH_TEST',
    });
  });

  it('tells a mechanic whether the finding was accepted or rejected and links the task (AUT-3196)', () => {
    const finding = {
      ...base,
      eventType: NotificationEventType.WORKSHOP_FINDING_DECIDED,
      taskId: 'task-1',
    };
    expect(buildPushMessage(finding)).toMatchObject({
      title: 'Befund übernommen',
      body: 'Auftrag WO-2026-0007',
      url: '/mechanic/tasks/task-1?pushTenant=tenant-1&pushSite=site-1',
    });
    expect(
      buildPushMessage({ ...finding, locale: 'en', decision: 'DECLINED' })
        ?.title,
    ).toBe('Finding rejected');
  });

  it.each([
    ['de', 'STOCK_TRANSFER_CANCELLED', 'Umlagerung storniert'],
    ['en', 'STOCK_TRANSFER_CANCELLED', 'Transfer cancelled'],
    ['de', 'STOCK_TRANSFER_DISCREPANCY', 'Differenz bei Umlagerung'],
    ['en', 'STOCK_TRANSFER_DISCREPANCY', 'Transfer difference'],
  ] as const)(
    'names and links the transfer in %s for %s (AUT-3555)',
    (locale, eventType, title) => {
      const message = buildPushMessage({
        eventType,
        locale,
        orderId: null,
        orderNumber: null,
        tenantId: 'tenant-1',
        siteId: null,
        decision: null,
        transfer: { id: 't-1', number: 'TR-2026-0001', siteId: 'site-1' },
      });

      expect(message).toEqual({
        title,
        body: `${locale === 'de' ? 'Umlagerung' : 'Transfer'} TR-2026-0001`,
        eventType,
        tag: `${eventType}:t-1`,
        url: '/stock-transfers/t-1?pushTenant=tenant-1&pushSite=site-1',
      });
    },
  );

  it('says that parts arrived and links the order (AUT-3555)', () => {
    expect(
      buildPushMessage({
        eventType: 'STOCK_TRANSFER_RECEIVED',
        locale: 'de',
        orderId: 'order-1',
        orderNumber: 'WO-1',
        tenantId: 'tenant-1',
        siteId: 'site-1',
        decision: null,
        transfer: { id: 't-1', number: 'TR-2026-0001', siteId: 'site-1' },
      }),
    ).toMatchObject({
      title: 'Teile eingetroffen',
      body: 'Auftrag WO-1',
      url: '/workshop/orders/order-1?pushTenant=tenant-1&pushSite=site-1',
    });
  });

  it('counts the stock transfer events in the quiet-hours summary (AUT-3555)', () => {
    expect(
      buildPushDigestMessage({
        locale: 'de',
        tenantId: 'tenant-1',
        eventTypes: [
          'STOCK_TRANSFER_CANCELLED',
          'STOCK_TRANSFER_DISCREPANCY',
          'STOCK_TRANSFER_DISCREPANCY',
          'STOCK_TRANSFER_RECEIVED',
        ],
      }).body,
    ).toBe(
      '1 Umlagerung storniert, 2 Differenzen bei Umlagerungen, Teile für 1 Auftrag eingetroffen',
    );
  });

  it('has no text for an event that is not pushed', () => {
    expect(
      buildPushMessage({
        ...base,
        eventType: NotificationEventType.CUSTOMER_ESTIMATE_SENT,
      }),
    ).toBeNull();
  });

  it('carries only the allowlisted keys and no customer data', () => {
    for (const eventType of [
      NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
      NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
      NotificationEventType.WORKSHOP_ORDER_READY,
      NotificationEventType.WORKSHOP_PART_REQUESTED,
      NotificationEventType.WORKSHOP_PARTS_READY,
      NotificationEventType.WORKSHOP_FINDING_DECIDED,
      NotificationEventType.PUSH_TEST,
    ]) {
      for (const locale of ['de', 'en'] as const) {
        const message = buildPushMessage({ ...base, eventType, locale });
        expect(message).not.toBeNull();
        for (const key of Object.keys(message!)) {
          expect(PUSH_DATA_KEYS).toContain(key);
        }
        const text = JSON.stringify(message);
        expect(text).not.toMatch(/@|\+\d{6,}|Mustermann|W-12345/);
      }
    }
  });
});

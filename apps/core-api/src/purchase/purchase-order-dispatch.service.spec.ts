import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PurchaseOrderStatus } from '@prisma/client';
import { PurchaseOrderDispatchService } from './purchase-order-dispatch.service.js';
import { buildPurchaseOrderEmail } from './purchase-order-document.data.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

const orderRow = {
  id: 'po-1',
  order_number: 'PO-2026-0006',
  status: PurchaseOrderStatus.DRAFT,
  vendor_id: 'v1',
  createdAt: new Date('2026-03-02T10:00:00Z'),
  expected_delivery_date: new Date('2027-01-15T00:00:00Z'),
  vendor: {
    name: 'Mahle',
    email: 'sales@mahle.example',
    own_customer_number: 'K1',
  },
  site: {
    name: 'Site',
    legal_entity: {
      name: 'Autohaus',
      address_street: 'Str 1',
      address_zip: '1010',
      address_city: 'Wien',
      email: 'einkauf@autohaus.example',
      phone: null,
    },
  },
  items: [
    {
      catalog_item_id: 'c1',
      quantity: 2,
      unit_cost: 5,
      catalog_item: { sku: 'S1', name: 'Filter', unit: 'pcs' },
    },
  ],
};

function build(overrides: { order?: unknown } = {}) {
  const findFirst = jest
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue('order' in overrides ? overrides.order : orderRow);
  const updateMany = jest
    .fn<(args: unknown) => Promise<{ count: number }>>()
    .mockResolvedValue({ count: 1 });
  const findUser = jest
    .fn<(args: unknown) => Promise<unknown>>()
    .mockResolvedValue({
      email: 'eva@autohaus.example',
      firstName: 'Eva',
      lastName: 'Teile',
    });
  const prisma = {
    user: { findFirst: findUser },
    purchaseOrder: { findFirst, updateMany },
    vendorArticle: {
      findMany: jest
        .fn<(args: unknown) => Promise<unknown[]>>()
        .mockResolvedValue([
          { catalog_item_id: 'c1', vendor_article_no: 'OX-1' },
        ]),
    },
  };
  const send = jest
    .fn<(m: unknown, o: unknown) => Promise<{ providerMessageId: string }>>()
    .mockResolvedValue({ providerMessageId: 'm1' });
  const providers = { resolve: jest.fn(() => ({ send })) };
  const audit = {
    recordTenantMutation: jest
      .fn<(p: unknown) => Promise<void>>()
      .mockResolvedValue(undefined),
  };
  const purchase = {
    markAsSent: jest
      .fn<(id: string) => Promise<unknown>>()
      .mockResolvedValue({ id: 'po-1', status: 'SENT' }),
  };
  const render = jest
    .fn<(input: unknown) => Promise<Buffer>>()
    .mockResolvedValue(Buffer.from('%PDF'));
  const service = new PurchaseOrderDispatchService(
    prisma as never,
    { getTenantId: async () => 't1' } as never,
    { getSiteId: async () => 's1' } as never,
    { render } as never,
    providers as never,
    audit as never,
    purchase as never,
  );
  return { service, prisma, send, audit, purchase, render };
}

describe('PurchaseOrderDispatchService (AUT-1568)', () => {
  beforeEach(() => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'noreply@acp.example';
  });

  it('renders a tenant and site scoped PDF with vendor article numbers', async () => {
    const { service, prisma, render } = build();
    const result = await service.renderPdf('po-1');
    expect(result.filename).toBe('PO-2026-0006.pdf');
    expect(result.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(result.data.lines[0].vendorArticleNo).toBe('OX-1');
    expect(result.data.deliveryDate).toEqual(new Date('2027-01-15T00:00:00Z'));
    const [[rendered]] = render.mock.calls;
    expect(rendered).toEqual(expect.objectContaining({ tenantId: 't1' }));
    expect(JSON.stringify(rendered)).toContain('OX-1');
    expect(prisma.purchaseOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'po-1', tenant_id: 't1', site_id: 's1' },
      }),
    );
    expect(prisma.vendorArticle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1', vendor_id: 'v1' }),
      }),
    );
  });

  it('e-mails the PDF to the vendor, marks sent and audits who/when/to whom', async () => {
    const { service, send, purchase, audit } = build();
    await expect(service.send('po-1', {})).resolves.toEqual({
      id: 'po-1',
      status: 'SENT',
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'sales@mahle.example',
        attachments: [
          expect.objectContaining({
            filename: 'PO-2026-0006.pdf',
            contentType: 'application/pdf',
          }),
        ],
      }),
      expect.anything(),
    );
    expect(purchase.markAsSent).toHaveBeenCalledWith('po-1');
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'PurchaseOrder',
        entityId: 'po-1',
        after: expect.objectContaining({ recipient: 'sales@mahle.example' }),
      }),
    );
  });

  it('uses an overridden recipient', async () => {
    const { service, send } = build();
    await service.send('po-1', { recipientEmail: 'other@mahle.example' });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'other@mahle.example' }),
      expect.anything(),
    );
  });

  it('keeps the order a draft when the e-mail is not delivered', async () => {
    process.env.NOTIFICATION_EMAIL_MODE = 'off';
    const { service, purchase, audit } = build();
    await expect(service.send('po-1', {})).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(purchase.markAsSent).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('keeps the order a draft when the provider fails', async () => {
    const { service, send, purchase } = build();
    send.mockRejectedValueOnce(new Error('boom'));
    await expect(service.send('po-1', {})).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_EMAIL_NOT_DELIVERED' },
    });
    expect(purchase.markAsSent).not.toHaveBeenCalled();
  });

  it('rejects sending when the vendor has no email and no recipient is given (AUT-1832)', async () => {
    const none = build({
      order: { ...orderRow, vendor: { ...orderRow.vendor, email: null } },
    });
    await expect(none.service.send('po-1', {})).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_RECIPIENT_INVALID' },
    });
    expect(none.send).not.toHaveBeenCalled();
  });

  it('rejects an invalid vendor address', async () => {
    const bad = build({
      order: { ...orderRow, vendor: { ...orderRow.vendor, email: 'nope' } },
    });
    await expect(bad.service.send('po-1', {})).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_RECIPIENT_INVALID' },
    });
  });

  it('rejects an order without lines and sends no e-mail', async () => {
    const empty = build({ order: { ...orderRow, items: [] } });
    await expect(empty.service.send('po-1', {})).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_NO_ITEMS' },
    });
    expect(empty.send).not.toHaveBeenCalled();
    expect(empty.render).not.toHaveBeenCalled();
    expect(empty.purchase.markAsSent).not.toHaveBeenCalled();
  });

  it('rejects sending to an inactive vendor with 409 and sends nothing', async () => {
    const inactive = build({
      order: {
        ...orderRow,
        vendor: { ...orderRow.vendor, is_active: false },
      },
    });
    await expect(inactive.service.send('po-1', {})).rejects.toMatchObject({
      status: 409,
      response: { code: 'PURCHASE_ORDER_VENDOR_INACTIVE' },
    });
    expect(inactive.send).not.toHaveBeenCalled();
    expect(inactive.render).not.toHaveBeenCalled();
    expect(inactive.purchase.markAsSent).not.toHaveBeenCalled();
  });

  it('answers 503 with a stable code when the renderer fails and sends nothing', async () => {
    const { service, render, send, purchase } = build();
    render.mockRejectedValueOnce(new Error('TIMEOUT'));
    await expect(service.send('po-1', {})).rejects.toMatchObject({
      status: 503,
      response: { code: 'PURCHASE_ORDER_PDF_UNAVAILABLE' },
    });
    expect(send).not.toHaveBeenCalled();
    expect(purchase.markAsSent).not.toHaveBeenCalled();
  });

  it('reserves the dispatch tenant and site scoped before the e-mail leaves', async () => {
    const { service, prisma, send } = build();
    await service.send('po-1', {});
    const [[claim]] = prisma.purchaseOrder.updateMany.mock.calls;
    expect(claim).toEqual({
      where: expect.objectContaining({
        id: 'po-1',
        tenant_id: 't1',
        site_id: 's1',
        status: PurchaseOrderStatus.DRAFT,
      }),
      data: { send_started_at: expect.any(Date) },
    });
    expect(
      prisma.purchaseOrder.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(send.mock.invocationCallOrder[0]);
    expect(prisma.purchaseOrder.updateMany).toHaveBeenCalledTimes(1);
  });

  it('takes over a reservation only after the time limit', async () => {
    jest.useFakeTimers({ now: new Date('2026-05-04T12:00:00Z') });
    try {
      const { service, prisma } = build();
      await service.send('po-1', {});
      const [[claim]] = prisma.purchaseOrder.updateMany.mock.calls;
      expect(claim).toMatchObject({
        where: {
          OR: [
            { send_started_at: null },
            { send_started_at: { lt: new Date('2026-05-04T11:50:00Z') } },
          ],
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers 409 and sends nothing while another request holds the reservation', async () => {
    const { service, prisma, send, render } = build();
    prisma.purchaseOrder.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.send('po-1', {})).rejects.toMatchObject({
      status: 409,
      response: { code: 'PURCHASE_ORDER_SEND_IN_PROGRESS' },
    });
    expect(render).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(prisma.purchaseOrder.updateMany).toHaveBeenCalledTimes(1);
  });

  it('frees its own reservation when the e-mail does not leave', async () => {
    const { service, prisma, send } = build();
    send.mockRejectedValueOnce(new Error('boom'));
    await expect(service.send('po-1', {})).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    const [[claim], [release]] = prisma.purchaseOrder.updateMany.mock.calls as [
      [{ data: { send_started_at: Date } }],
      [unknown],
    ];
    expect(release).toEqual({
      where: {
        id: 'po-1',
        tenant_id: 't1',
        site_id: 's1',
        send_started_at: claim.data.send_started_at,
      },
      data: { send_started_at: null },
    });
  });

  it('keeps the reservation when the e-mail left but the status update failed', async () => {
    const { service, prisma, purchase } = build();
    purchase.markAsSent.mockRejectedValueOnce(new Error('db gone'));
    await expect(service.send('po-1', {})).rejects.toThrow('db gone');
    expect(prisma.purchaseOrder.updateMany).toHaveBeenCalledTimes(1);
  });

  const grazRow = {
    ...orderRow,
    supplier_note: 'bitte vor 10 Uhr',
    site: {
      ...orderRow.site,
      name: 'Graz',
      address_street: 'Annenstraße 2',
      address_zip: '8020',
      address_city: 'Graz',
    },
  };

  const asUser = <T>(run: () => Promise<T>) =>
    TenantContextStorage.run(() => {
      TenantContextStorage.setUser({ userId: 'u1', tenantId: 't1' } as never);
      return run();
    });

  it('e-mails the site as delivery address with the remark and the signed-in contact (AUT-3299)', async () => {
    const { service, send, prisma, render } = build({ order: grazRow });
    await asUser(() => service.send('po-1', {}));
    const [[mail]] = send.mock.calls;
    const { text } = mail as { text: string };
    expect(text).toContain('Lieferadresse: Graz, Annenstraße 2, 8020 Graz');
    expect(text).toContain('Bemerkung: bitte vor 10 Uhr');
    expect(text).toContain('Ansprechpartner: Eva Teile, eva@autohaus.example');
    expect(JSON.stringify(render.mock.calls)).toContain('Annenstraße 2');
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          firebaseUid: 'u1',
          memberships: { some: { tenant_id: 't1' } },
        },
      }),
    );
  });

  it('names delivery address and remark in a change mail, not in a cancellation (AUT-3299)', async () => {
    const data = (await build({ order: grazRow }).service.renderPdf('po-1'))
      .data;
    expect(
      buildPurchaseOrderEmail({ ...data, notice: 'change' }, 'de').text,
    ).toContain('Lieferadresse: Graz, Annenstraße 2, 8020 Graz');
    expect(
      buildPurchaseOrderEmail({ ...data, notice: 'cancellation' }, 'de').text,
    ).not.toContain('Lieferadresse');
  });

  it('never uses the company address as delivery address and omits empty remark and contact', async () => {
    const { service, send } = build();
    await service.send('po-1', { language: 'en' });
    const [[mail]] = send.mock.calls;
    const { text } = mail as { text: string };
    expect(text).toContain('Delivery address: Site\n');
    expect(text).not.toContain('1010 Wien');
    expect(text).not.toContain('Remark:');
    expect(text).not.toContain('Contact:');
  });

  it('AUT-3294: refuses to send a completed order with nothing to report', async () => {
    const done = build({
      order: { ...orderRow, status: PurchaseOrderStatus.COMPLETED },
    });
    await expect(
      done.service.send('po-1', { resend: true }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'PURCHASE_ORDER_RESEND_NOT_ALLOWED' },
    });
    expect(done.send).not.toHaveBeenCalled();
  });

  it('AUT-3294: sends no unchanged order again to an inactive vendor', async () => {
    const inactive = build({
      order: {
        ...orderRow,
        status: PurchaseOrderStatus.SENT,
        vendor: { ...orderRow.vendor, is_active: false },
      },
    });
    await expect(
      inactive.service.send('po-1', { resend: true }),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_VENDOR_INACTIVE' },
    });
    expect(inactive.send).not.toHaveBeenCalled();
  });

  it('AUT-3294: names no change once the supplier was told', async () => {
    const told = build({
      order: {
        ...orderRow,
        status: PurchaseOrderStatus.SENT,
        supplier_change_pending: false,
        supplier_change_since: new Date('2026-03-03T10:00:00Z'),
      },
    });
    const { data } = await told.service.renderPdf('po-1');
    expect(data.notice).toBeUndefined();
  });

  it('AUT-3294: a pending change does not count a replacement line, which is not printed', async () => {
    const changed = build({
      order: {
        ...orderRow,
        status: PurchaseOrderStatus.SENT,
        supplier_change_pending: true,
        supplier_change_since: new Date('2026-03-03T10:00:00Z'),
        items: [
          { ...orderRow.items[0], id: 'ordered' },
          {
            ...orderRow.items[0],
            id: 'replacement',
            replaces: [{ id: 'link-1' }],
          },
        ],
      },
    });
    Object.assign(changed.prisma, {
      auditLog: {
        findMany: async () => [
          {
            entity_id: 'replacement',
            action: 'UPDATE',
            diff: { unit_cost: { before: null, after: '5' } },
            occurred_at: new Date('2026-03-04T10:00:00Z'),
          },
        ],
      },
      catalogItem: { findMany: async () => [] },
    });

    const { data } = await changed.service.renderPdf('po-1');

    expect(data.notice).toBeUndefined();
  });

  it('returns 404 for an order outside the tenant scope', async () => {
    const { service } = build({ order: null });
    await expect(service.renderPdf('po-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

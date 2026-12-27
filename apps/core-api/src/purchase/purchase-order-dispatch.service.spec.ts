import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PurchaseOrderStatus } from '@prisma/client';
import { PurchaseOrderDispatchService } from './purchase-order-dispatch.service.js';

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
  const prisma = {
    purchaseOrder: { findFirst },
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

  it('AUT-3294: refuses to send a completed order with nothing to report', async () => {
    const done = build({
      order: { ...orderRow, status: PurchaseOrderStatus.COMPLETED },
    });
    await expect(done.service.send('po-1', {})).rejects.toMatchObject({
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
    await expect(inactive.service.send('po-1', {})).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_VENDOR_INACTIVE' },
    });
    expect(inactive.send).not.toHaveBeenCalled();
  });

  it('returns 404 for an order outside the tenant scope', async () => {
    const { service } = build({ order: null });
    await expect(service.renderPdf('po-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

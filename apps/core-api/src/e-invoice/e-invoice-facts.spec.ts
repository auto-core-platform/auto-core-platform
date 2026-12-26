import { CostBearer, Prisma } from '@prisma/client';
import { loadEInvoiceFacts } from './e-invoice-facts.js';

function buildTx(order: object | null, override: object | null = null) {
  return {
    legalEntity: { findFirstOrThrow: jest.fn().mockResolvedValue({}) },
    eInvoiceRecipientRequirement: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    invoiceEInvoiceOverride: {
      findFirst: jest.fn().mockResolvedValue(override),
    },
    invoiceItem: { findMany: jest.fn().mockResolvedValue([]) },
    workshopOrder: { findFirst: jest.fn().mockResolvedValue(order) },
  } as unknown as Prisma.TransactionClient;
}

const invoice = {
  id: 'invoice-1',
  customer_id: 'leasing',
  vehicle_sale_id: null,
  workshop_order_id: 'order-1',
  site_id: 'site-1',
  global_discount_type: null,
  global_discount_value: null,
  items: [],
};
const orderReference = async (
  tx: Prisma.TransactionClient,
  extra: { cost_bearer?: CostBearer } = {},
) =>
  (
    await loadEInvoiceFacts(tx, 'tenant-1', 'entity-1', {
      ...invoice,
      ...extra,
    })
  ).purchaseOrderReference;

describe('e-invoice order reference (AUT-4588)', () => {
  it('is the order number of the payer', async () => {
    const tx = buildTx({
      payer_order_number: 'PO-4588',
      payer_approval_number: 'FR-77',
    });

    await expect(orderReference(tx)).resolves.toBe('PO-4588');
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it('is the approval number without an order number', async () => {
    const tx = buildTx({ payer_approval_number: 'FR-77' });

    await expect(orderReference(tx)).resolves.toBe('FR-77');
  });

  it('gives way to the value entered on the draft', async () => {
    const tx = buildTx(
      { payer_order_number: 'PO-4588' },
      { purchase_order_reference: 'MANUAL-1' },
    );

    await expect(orderReference(tx)).resolves.toBe('MANUAL-1');
  });

  it('stays empty for an order without numbers and for a warranty invoice', async () => {
    await expect(orderReference(buildTx({}))).resolves.toBeNull();
    await expect(
      orderReference(buildTx({ payer_order_number: 'PO-4588' }), {
        cost_bearer: CostBearer.WARRANTY,
      }),
    ).resolves.toBeNull();
  });
});

describe('e-invoice unit of a labor line (AUT-4352)', () => {
  it('counts a fixed-price line as one piece and timed labor in hours', async () => {
    const tx = buildTx({});
    const row = (id: string, isFixed: boolean) => ({
      id,
      catalog_item: null,
      workshop_task_line_item: { type: 'LABOR', is_fixed_price: isFixed },
    });
    jest
      .mocked(tx.invoiceItem.findMany)
      .mockResolvedValue([row('fixed', true), row('timed', false)] as never);

    const facts = await loadEInvoiceFacts(tx, 'tenant-1', 'entity-1', invoice);

    expect(facts.lineUnits).toEqual({
      fixed: { unit: 'pcs' },
      timed: { unit: 'h' },
    });
  });
});

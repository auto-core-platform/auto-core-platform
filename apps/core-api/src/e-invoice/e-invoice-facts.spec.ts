import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma } from '@prisma/client';
import { einvoiceProfiles } from '../finance/einvoice/einvoice-profile.registry.js';
import {
  caseThreeLines,
  invoiceInput,
} from '../finance/einvoice/einvoice-standard-invoice.spec.support.js';
import { buildEInvoiceCandidate } from './e-invoice-candidate.js';
import {
  frozenUnitsOf,
  loadCorrectionFacts,
  loadEInvoiceFacts,
} from './e-invoice-facts.js';

function buildTx(order: object | null, override: object | null = null) {
  return {
    legalEntity: { findFirstOrThrow: vi.fn().mockResolvedValue({}) },
    eInvoiceRecipientRequirement: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    invoiceEInvoiceOverride: {
      findFirst: vi.fn().mockResolvedValue(override),
    },
    invoiceItem: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: { findFirst: vi.fn().mockResolvedValue(order) },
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
    vi
      .mocked(tx.invoiceItem.findMany)
      .mockResolvedValue([row('fixed', true), row('timed', false)] as never);

    const facts = await loadEInvoiceFacts(tx, 'tenant-1', 'entity-1', invoice);

    expect(facts.lineUnits).toEqual({
      fixed: { unit: 'pcs' },
      timed: { unit: 'h' },
    });
  });
});

describe('e-invoice facts of a collective invoice (AUT-4542)', () => {
  const [, xrechnung] = einvoiceProfiles;
  const input = () => invoiceInput(xrechnung, { lines: caseThreeLines });
  const units = {
    'line-1': { unit: 'pcs' },
    'line-2': { unit: 'pcs' },
    'line-3': { unit: 'pcs' },
  };

  it('takes the units from the snapshot and leaves out a line without one', () => {
    const { snapshot } = input();
    expect(frozenUnitsOf(snapshot)).toEqual(units);
    delete snapshot.items[1].unit;
    expect(frozenUnitsOf(snapshot)).toEqual({
      'line-1': { unit: 'pcs' },
      'line-3': { unit: 'pcs' },
    });
    expect(frozenUnitsOf(invoiceInput(xrechnung).snapshot)).toBeUndefined();
  });

  it('credits an original that was issued as a PDF with its frozen units', async () => {
    const tx = buildTx({});
    const load = (original: Parameters<typeof loadCorrectionFacts>[4]) =>
      loadCorrectionFacts(tx, 'tenant-1', 'entity-1', invoice, original);

    expect((await load(input().snapshot)).lineUnits).toEqual(units);
    expect(tx.invoiceItem.findMany).not.toHaveBeenCalled();
    await load(invoiceInput(xrechnung).snapshot);
    expect(tx.invoiceItem.findMany).toHaveBeenCalledTimes(1);
  });

  it('names the missing buyer reference in the refusal', () => {
    const { snapshot, facts } = input();
    expect(() =>
      buildEInvoiceCandidate(
        {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          legalEntityId: 'entity-1',
          sourceId: 'source-1',
          draftVersion: '1',
          profile: xrechnung,
          snapshot,
          facts: { ...facts, buyerReference: null },
        },
        'PREVIEW',
      ),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'E_INVOICE_FACTS_INCOMPLETE',
          missingFields: ['buyer_reference'],
        }),
      }),
    );
  });
});

describe('e-invoice order reference of a sales order (AUT-4910)', () => {
  const salesInvoice = {
    ...invoice,
    workshop_order_id: null,
    sales_order_id: 'so-1',
  };
  const load = async (
    override: object | null = null,
    billTo: string | null = null,
  ) => {
    const findFirst = vi.fn().mockResolvedValue({
      payer_order_number: 'PO-4910',
      customer_id: 'leasing',
      bill_to_customer_id: billTo,
    });
    const tx = Object.assign(buildTx(null, override), {
      salesOrder: { findFirst },
    });
    const facts = await loadEInvoiceFacts(
      tx,
      'tenant-1',
      'entity-1',
      salesInvoice,
    );
    return { reference: facts.purchaseOrderReference, findFirst };
  };

  it("is the customer's order number of the sales order", async () => {
    const { reference, findFirst } = await load();

    expect(reference).toBe('PO-4910');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'so-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it('is empty when the invoice goes to somebody else than the order recipient', async () => {
    const { reference } = await load(null, 'other-company');

    expect(reference).toBeNull();
  });

  it('gives way to the value typed on the draft', async () => {
    const { reference } = await load({ purchase_order_reference: 'MANUAL-1' });

    expect(reference).toBe('MANUAL-1');
  });
});

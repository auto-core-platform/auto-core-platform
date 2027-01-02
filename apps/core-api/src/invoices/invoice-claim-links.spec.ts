import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma, WarrantyClaimStatus } from '@prisma/client';
import {
  claimsOfInvoiceLines,
  loadInvoicePerClaim,
  loadLineClaims,
  refreshDraftClaimLinks,
} from './invoice-claim-links.js';

const row = (
  lineId: string,
  claimId: string,
  status: WarrantyClaimStatus = WarrantyClaimStatus.DRAFT,
) => ({
  workshop_task_line_item_id: lineId,
  warranty_claim_id: claimId,
  warranty_claim: { status },
});

function database(rows: ReturnType<typeof row>[], config?: object) {
  const tx = {
    warrantyClaimLine: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { workshop_task_line_item_id: { in: string[] } };
        }) =>
          rows.filter((r) =>
            where.workshop_task_line_item_id.in.includes(
              r.workshop_task_line_item_id,
            ),
          ),
      ),
    },
    warrantyBrandSetting: {
      findFirst: vi.fn(async () => (config ? { config } : null)),
    },
    invoiceItem: { updateMany: vi.fn(async () => ({ count: 1 })) },
    invoice: { updateMany: vi.fn(async () => ({ count: 1 })) },
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient };
}

/** One task of the customer with a plain line and one that warranty pays. */
const order = {
  tasks: [
    {
      cost_bearer: CostBearer.CUSTOMER,
      line_items: [
        { id: 'own', cost_bearer: null },
        { id: 'paid', cost_bearer: CostBearer.WARRANTY },
      ],
    },
  ],
};
const claims = [row('own', 'claim-a'), row('paid', 'claim-b')];

describe('invoice claim links (AUT-4656)', () => {
  it('takes the open claim of a line before a closed one', async () => {
    const { client } = database([
      row('l1', 'open'),
      row('l1', 'closed', WarrantyClaimStatus.CLOSED),
      row('l2', 'older', WarrantyClaimStatus.CLOSED),
      row('l2', 'newer', WarrantyClaimStatus.CLOSED),
    ]);

    const found = await loadLineClaims(client, 't', ['l1', 'l2']);

    expect(Object.fromEntries(found)).toEqual({ l1: 'open', l2: 'newer' });
  });

  it.each([
    [CostBearer.WARRANTY, true, ['own', 'paid']],
    [CostBearer.CUSTOMER, true, []],
    [undefined, false, ['paid']],
  ])(
    'links the lines of a %s invoice, split %s: %j',
    async (costBearer, splitInvoicing, expected) => {
      const found = await claimsOfInvoiceLines(database(claims).client, {
        tenantId: 't',
        costBearer,
        splitInvoicing,
        order,
        lineIds: ['own', 'paid', null],
      });

      expect([...found.keys()].sort()).toEqual(expected);
    },
  );

  it.each([
    [undefined, false],
    [{ fields: [] }, false],
    [{ invoicePerClaim: true }, true],
  ])('reads the brand setting %j as %s', async (config, expected) => {
    const { client } = database([], config);

    await expect(loadInvoicePerClaim(client, 't', 7)).resolves.toBe(expected);
    await expect(loadInvoicePerClaim(client, 't', null)).resolves.toBe(false);
  });

  it('writes only the links that changed before issuing', async () => {
    const { tx, client } = database([row('same', 'c1'), row('new', 'c1')]);

    await refreshDraftClaimLinks(
      client,
      't',
      {
        id: 'inv',
        cost_bearer: CostBearer.WARRANTY,
        warranty_claim_id: 'c1',
        items: [
          {
            id: 'i1',
            workshop_task_line_item_id: 'same',
            warranty_claim_id: 'c1',
          },
          {
            id: 'i2',
            workshop_task_line_item_id: 'new',
            warranty_claim_id: null,
          },
        ],
      },
      {},
      true,
    );

    expect(tx.invoiceItem.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.invoiceItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'i2', tenant_id: 't' },
      data: { warranty_claim_id: 'c1' },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['replaced by another claim', [row('line', 'c2')], 'c2'],
    ['removed from the claim', [], null],
  ])(
    'hands the snapshot the new links after the line was %s (AUT-4228)',
    async (_case, rows, expected) => {
      const { client } = database(rows);
      const invoice = {
        id: 'inv',
        cost_bearer: CostBearer.WARRANTY,
        warranty_claim_id: 'c1',
        items: [
          {
            id: 'i1',
            workshop_task_line_item_id: 'line',
            warranty_claim_id: 'c1',
          },
        ],
      };

      await refreshDraftClaimLinks(client, 't', invoice, {}, true);

      expect(invoice.warranty_claim_id).toBe(expected);
      expect(invoice.items[0].warranty_claim_id).toBe(expected);
    },
  );
});

import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma } from '@prisma/client';
import { loadImportedOrders } from './open-workshop-order-import.parents.js';
import {
  checkPayer,
  payerLaborRate,
  type PayerContext,
} from './open-workshop-order-import.payer.js';
import type { ImportedOrder } from './open-workshop-order-import.types.js';

const D = (value: number) => new Prisma.Decimal(value);
const group = (rate: number) => ({ hourly_rate: D(rate), is_active: true });

const ctx = {
  splitInvoicing: true,
  customerIds: new Map([
    ['EXT-INS', 'insurer'],
    ['EXT-MAKER', 'maker'],
  ]),
  configuredPayers: [
    {
      cost_bearer: CostBearer.WARRANTY,
      brand_id: null,
      legal_entity_id: null,
      payer_customer_id: 'maker',
      labor_price_group: group(90),
    },
  ],
} as unknown as PayerContext;

const provider = (id: string, rate?: number) => ({
  customer_id: id,
  customer: { labor_price_group: rate ? group(rate) : null },
});

const order = (
  warranty_providers: ImportedOrder['warranty_providers'],
): ImportedOrder => ({
  id: 'wo-1',
  open: true,
  cancelled: false,
  payer_id: 'cust',
  vehicle_brand_id: null,
  warranty_providers,
  tax_country: null,
});

const check = (payerExternalId: string, imported: ImportedOrder) =>
  checkPayer(
    {
      bearer: CostBearer.WARRANTY,
      payerExternalId,
      order: imported,
      required: true,
    },
    ctx,
  );

describe('open order import and the vehicle warranty (AUT-4587)', () => {
  it('WHEN a warranty runs on the vehicle THEN the file must name its provider', () => {
    const imported = order([provider('insurer')]);
    expect(check('EXT-INS', imported).errors).toEqual([]);
    expect(check('EXT-MAKER', imported).errors).toHaveLength(1);
  });

  it('WHEN no setting names the provider THEN the provider price group is billed', () => {
    const imported = order([provider('insurer', 150)]);
    expect(payerLaborRate(CostBearer.WARRANTY, imported, ctx)?.toString()).toBe(
      '150',
    );
  });

  it('WHEN two warranties run THEN no payer or rate is taken from the settings', () => {
    const imported = order([provider('insurer'), provider('other')]);
    expect(check('EXT-MAKER', imported)).toMatchObject({
      errors: [],
      warnings: [{ code: 'COST_BEARER_PAYER_AMBIGUOUS' }],
    });
    expect(payerLaborRate(CostBearer.WARRANTY, imported, ctx)).toBeNull();
  });

  it('WHEN the server runs over midnight THEN the warranties of the new day are read', async () => {
    const findMany = vi.fn(async (_args: unknown) => []);
    const prisma = {
      externalIdMapping: {
        findMany: vi.fn(async () => [
          { external_id: 'A', entity_id: 'wo-1' },
        ]),
      },
      workshopOrder: { findMany },
    };
    const read = () =>
      loadImportedOrders(
        prisma as never,
        { tenantId: 't1', sourceSystem: 's' },
        ['A'],
      );
    vi.useFakeTimers({ now: new Date('2030-03-01T12:00:00Z') });
    try {
      await read();
      vi.setSystemTime(new Date('2030-03-02T12:00:00Z'));
      await read();
    } finally {
      vi.useRealTimers();
    }
    const [first, second] = findMany.mock.calls.map(([args]) =>
      JSON.stringify(args),
    );
    expect(first).toContain('2030-03-01');
    expect(second).toContain('2030-03-02');
    expect(second).not.toContain('2030-03-01');
  });
});

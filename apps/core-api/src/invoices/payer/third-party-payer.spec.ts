import { ConflictException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { groupForPayer } from '../invoice-split-creation.helpers.js';
import { loadPayerBook } from './third-party-payer.js';

const setting = (
  payer: string,
  over: { brand_id?: number | null; legal_entity_id?: string | null } = {},
) => ({
  cost_bearer: CostBearer.WARRANTY,
  brand_id: null,
  legal_entity_id: null,
  payer_customer_id: payer,
  labor_price_group: null,
  ...over,
});

function book(
  rows: ReturnType<typeof setting>[],
  opts: {
    legalEntityId?: string;
    providers?: string[];
    ownRate?: number;
    chosen?: string[];
  } = {},
) {
  const tx = {
    site: {
      findFirst: vi.fn(async () => ({
        legal_entity_id: opts.legalEntityId ?? 'le-a',
      })),
    },
    costBearerPayer: { findMany: vi.fn(async () => rows) },
    vehicleParty: {
      findMany: vi.fn(async () =>
        (opts.providers ?? []).map((customer_id) => ({ customer_id })),
      ),
    },
    customer: {
      findMany: vi.fn(async () =>
        (opts.chosen ?? opts.providers ?? []).map((id) => ({
          id,
          labor_price_group: opts.ownRate
            ? {
                hourly_rate: new Prisma.Decimal(opts.ownRate),
                is_active: true,
                rates: [],
              }
            : null,
        })),
      ),
    },
  };
  return loadPayerBook(
    tx as unknown as Prisma.TransactionClient,
    { tenantId: 't1', siteId: 's1', vehicleId: 'v1', brandId: 7 },
    opts.chosen,
  );
}

const propose = async (...args: Parameters<typeof book>) =>
  (await book(...args)).propose(CostBearer.WARRANTY);

describe('loadPayerBook (AUT-4587)', () => {
  const rows = [
    setting('general'),
    setting('company-a', { legal_entity_id: 'le-a' }),
    setting('brand', { brand_id: 7 }),
    setting('brand-company-b', { brand_id: 7, legal_entity_id: 'le-b' }),
  ];

  it('WHEN two companies differ for one brand THEN each gets its own payer', async () => {
    const perCompany = [
      setting('importer-a', { brand_id: 7, legal_entity_id: 'le-a' }),
      setting('importer-b', { brand_id: 7, legal_entity_id: 'le-b' }),
    ];
    await expect(
      propose(perCompany, { legalEntityId: 'le-a' }),
    ).resolves.toMatchObject({ payerCustomerId: 'importer-a' });
    await expect(
      propose(perCompany, { legalEntityId: 'le-b' }),
    ).resolves.toMatchObject({ payerCustomerId: 'importer-b' });
  });

  it('WHEN several settings match THEN company+brand beats brand, company and general', async () => {
    await expect(
      propose(rows, { legalEntityId: 'le-b' }),
    ).resolves.toMatchObject({ payerCustomerId: 'brand-company-b' });
    await expect(propose(rows)).resolves.toMatchObject({
      payerCustomerId: 'brand',
    });
    await expect(propose(rows.slice(0, 2))).resolves.toMatchObject({
      payerCustomerId: 'company-a',
    });
    await expect(
      propose(rows.slice(0, 2), { legalEntityId: 'le-b' }),
    ).resolves.toMatchObject({ payerCustomerId: 'general' });
  });

  it('WHEN a warranty runs on the vehicle THEN its provider beats the settings', async () => {
    await expect(
      propose(rows, { providers: ['insurer'], ownRate: 80 }),
    ).resolves.toMatchObject({
      payerCustomerId: 'insurer',
      source: 'VEHICLE_WARRANTY',
      laborHourlyRate: new Prisma.Decimal(80),
    });
  });

  it('WHEN two warranties run THEN the proposal fails but a choice still resolves', async () => {
    const payerBook = await book(rows, {
      providers: ['ins-1', 'ins-2'],
      chosen: ['ins-2'],
    });
    expect(() => payerBook.propose(CostBearer.WARRANTY)).toThrow(
      ConflictException,
    );
    expect(payerBook.resolve(CostBearer.WARRANTY, null).error).toBeInstanceOf(
      ConflictException,
    );
    expect(payerBook.resolve(CostBearer.WARRANTY, 'ins-2')).toMatchObject({
      payerCustomerId: 'ins-2',
      chosen: true,
      source: 'TASK',
    });
  });

  it('WHEN nothing matches THEN the choice carries the error instead of a payer', async () => {
    const payerBook = await book([]);
    const choice = payerBook.resolve(CostBearer.WARRANTY, null);
    expect(choice.payerCustomerId).toBeNull();
    expect(choice.source).toBe('MISSING');
    expect(choice.error).toBeInstanceOf(ConflictException);
  });
});

describe('groupForPayer (AUT-4587)', () => {
  const group = (payerCustomerId: string, chosen: boolean) => ({
    costBearer: CostBearer.WARRANTY,
    payer: {
      payerCustomerId,
      chosen,
      laborHourlyRate: null,
      source: 'SETTING' as const,
    },
  });

  it('takes the exact payer of several groups', () => {
    const groups = [group('a', false), group('b', true)];
    expect(groupForPayer(groups, CostBearer.WARRANTY, 'b')).toBe(groups[1]);
    expect(groupForPayer(groups, CostBearer.WARRANTY, 'c')).toBeUndefined();
  });

  it('does not take another payer for a warranty draft, chosen or proposed', () => {
    const proposed = [group('new', false)];
    expect(groupForPayer(proposed, CostBearer.WARRANTY, 'old')).toBeUndefined();
    expect(groupForPayer(proposed, CostBearer.WARRANTY, 'new')).toBe(
      proposed[0],
    );
  });

  it('takes the customer group whoever the draft is made out to', () => {
    const groups = [{ costBearer: CostBearer.CUSTOMER }];
    expect(groupForPayer(groups, CostBearer.CUSTOMER, 'anyone')).toBe(
      groups[0],
    );
  });
});

describe('recall work (AUT-4587, AUT-4590)', () => {
  const rows = [setting('maker', { brand_id: 7 })];

  it.each([
    ['one insurer warranty runs', ['insurer']],
    ['two warranties run', ['insurer', 'other']],
  ])(
    'WHEN %s THEN recall work still goes to the brand payer',
    async (_name, providers) => {
      const payers = await book(rows, { providers });
      expect(payers.propose(CostBearer.WARRANTY, true)).toMatchObject({
        payerCustomerId: 'maker',
        source: 'SETTING',
      });
      expect(
        payers.resolve(CostBearer.WARRANTY, null, true).payerCustomerId,
      ).toBe('maker');
      expect(
        payers.resolve(CostBearer.WARRANTY, 'chosen', true).payerCustomerId,
      ).toBe('chosen');
    },
  );
});

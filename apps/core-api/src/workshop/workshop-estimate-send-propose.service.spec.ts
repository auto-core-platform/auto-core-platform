import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  bindEstimateSendPreviewHost,
  runEstimateSendPreview,
} from './workshop-estimate-send-propose.preview.js';
import { WorkshopEstimateSendProposeService } from './workshop-estimate-send-propose.service.js';

const RAW_EMAIL = 'kva.recipient@example.com';
const TENANT_ID = '00000000-0000-4000-8000-000000000101';
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000102';
const SITE_ID = '00000000-0000-4000-8000-000000000103';
const ORDER_ID = '00000000-0000-4000-8000-000000000104';

describe('WorkshopEstimateSendProposeService enrichInput', () => {
  const mockEstimates = {
    createDraft: vi.fn(),
    createRevision: vi.fn(),
  };

  const service = new WorkshopEstimateSendProposeService(
    {
      financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
      revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
      site: {
        findFirst: vi.fn().mockResolvedValue({ id: SITE_ID }),
      },
      workshopOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: ORDER_ID,
          site_id: SITE_ID,
          customer: {
            id: CUSTOMER_ID,
            contact_email_ok: true,
            email: RAW_EMAIL,
          },
          vehicle: { make: 'VW', model: 'Golf' },
          tasks: [
            {
              line_items: [
                {
                  id: 'line-1',
                  type: 'LABOR',
                  item_no: 'L1',
                  description: 'Labor',
                  quantity: 1,
                  unit_price: 50,
                  part_execution_status: null,
                },
              ],
            },
          ],
        }),
      },
      workshopEstimate: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      workshopEstimateVersion: {
        findFirst: vi.fn(),
      },
    } as never,
    {
      getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
    } as never,
    {
      getSiteId: vi.fn().mockResolvedValue(SITE_ID),
    } as never,
    mockEstimates as never,
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pins customer id and recipient HMAC without storing the raw email', async () => {
    const enriched = await service.enrichInput({
      workshop_order_id: ORDER_ID,
      channel: 'email',
    });
    const serialized = JSON.stringify(enriched);
    expect(serialized).not.toContain(RAW_EMAIL);
    expect(enriched).toMatchObject({
      pinned_customer_id: CUSTOMER_ID,
      pinned_lines_digest: expect.any(String),
      pinned_recipient_pin: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });
});

describe('WorkshopEstimateSendProposeService preview amounts (AUT-2528)', () => {
  const line = (
    id: string,
    type: string,
    qty: number,
    price: string,
    gross?: string,
    rate?: number,
  ) => ({
    id,
    type,
    item_no: id,
    description: id,
    quantity: new Prisma.Decimal(qty),
    unit_price: new Prisma.Decimal(price),
    gross_unit_price: gross ? new Prisma.Decimal(gross) : null,
    line_discount_type: null as 'PERCENTAGE' | null,
    line_discount_value: null as Prisma.Decimal | null,
    tax_rate: rate === undefined ? null : new Prisma.Decimal(rate),
    part_execution_status: null,
    fitment_notes: null,
    package_version_id: null,
  });
  const lineItems = [
    line('labor', 'LABOR', 2, '89.99'),
    line('part', 'PART', 3, '12.35'),
    line('fee', 'FEE', 1, '8.33', '9.99'),
  ];
  const build = (items: ReturnType<typeof line>[]) =>
    new WorkshopEstimateSendProposeService(
      {
        financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
        revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
        site: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: SITE_ID, legal_entity: null }),
        },
        user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
        tenantMember: {
          findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
        },
        workshopOrder: {
          findFirst: vi.fn().mockResolvedValue({
            id: ORDER_ID,
            site_id: SITE_ID,
            customer: {
              id: CUSTOMER_ID,
              contact_email_ok: true,
              email: RAW_EMAIL,
            },
            vehicle: { make: 'VW', model: 'Golf' },
            tasks: [{ line_items: items }],
          }),
        },
        workshopEstimate: { findFirst: vi.fn().mockResolvedValue(null) },
        workshopEstimateVersion: { findFirst: vi.fn() },
      } as never,
      {
        getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
        getAuthenticatedUser: vi
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'uid-1' }),
      } as never,
      { getSiteId: vi.fn().mockResolvedValue(SITE_ID) } as never,
      { createDraft: vi.fn(), createRevision: vi.fn() } as never,
    );

  it('previews the gross price of the FEE line and a total the lines add up to', async () => {
    const service = build(lineItems);
    const preview = await runEstimateSendPreview(
      bindEstimateSendPreviewHost(service),
      { workshop_order_id: ORDER_ID, channel: 'email' },
      { site_id: SITE_ID },
    );
    const { lines, totals } = preview;
    expect(lines.map((l) => l.gross)).toEqual(['215.97', '44.46', '9.99']);
    expect(totals.gross).toBe('270.42');
    expect(totals.rounding).toBe('-0.01');
    const shown = lines.reduce(
      (sum, l) => sum.add(l.gross),
      new Prisma.Decimal(0),
    );
    expect(shown.toFixed(2)).toBe(totals.gross);
    expect(
      await service.buildPolicyContext({
        workshop_order_id: ORDER_ID,
        channel: 'email',
      }),
    ).toEqual({
      amount_eur: 270.42,
    });
  });

  it('previews each line at its own VAT rate (AUT-4368)', async () => {
    const { totals } = await runEstimateSendPreview(
      bindEstimateSendPreviewHost(
        build([
          line('ten', 'LABOR', 1, '100', undefined, 10),
          line('zero', 'FEE', 1, '100', undefined, 0),
          line('standard', 'PART', 1, '100'),
        ]),
      ),
      { workshop_order_id: ORDER_ID, channel: 'email' },
      { site_id: SITE_ID },
    );
    expect(totals).toMatchObject({
      net: '300.00',
      vat: '30.00',
      gross: '330.00',
    });
  });

  it.each([
    ['ZERO_UNIT_PRICE', line('free', 'PART', 1, '0')],
    [
      'CLAIMED_FITMENT',
      { ...line('fit', 'PART', 1, '10'), fitment_notes: 'Passt laut Kunde' },
    ],
  ])(
    'refuses an agent send proposal for %s (AUT-4774)',
    async (code, blocked) => {
      await expect(
        build([blocked as ReturnType<typeof line>]).enrichInput({
          workshop_order_id: ORDER_ID,
          channel: 'email',
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'ESTIMATE_CUSTOMER_SEND_BLOCKED',
          blockers: [{ code }],
        },
      });
    },
  );

  it('changes the lines digest when only the VAT rate changes', async () => {
    const digestOf = async (rate: number): Promise<unknown> => {
      const enriched = await build([
        line('fee', 'FEE', 1, '100', undefined, rate),
      ]).enrichInput({ workshop_order_id: ORDER_ID, channel: 'email' });
      return (enriched as Record<string, unknown>).pinned_lines_digest;
    };
    expect(await digestOf(20)).not.toBe(await digestOf(10));
  });

  it('changes the lines digest when only the gross price changes', async () => {
    const digestOf = async (gross: string): Promise<unknown> => {
      const enriched = await build([
        line('fee', 'FEE', 1, '8.33', gross),
      ]).enrichInput({
        workshop_order_id: ORDER_ID,
        channel: 'email',
      });
      return (enriched as Record<string, unknown>).pinned_lines_digest;
    };
    expect(await digestOf('9.99')).not.toBe(await digestOf('10.00'));
  });

  it('changes the lines digest when only the line discount changes (AUT-4354)', async () => {
    const digestOf = async (percent?: number): Promise<unknown> => {
      const stored = line('part', 'PART', 1, '100');
      const enriched = await build([
        percent === undefined
          ? stored
          : {
              ...stored,
              line_discount_type: 'PERCENTAGE' as const,
              line_discount_value: new Prisma.Decimal(percent),
            },
      ]).enrichInput({ workshop_order_id: ORDER_ID, channel: 'email' });
      return (enriched as Record<string, unknown>).pinned_lines_digest;
    };
    const tenPercent = await digestOf(10);
    expect(await digestOf(50)).not.toBe(tenPercent);
    expect(await digestOf(0)).not.toBe(tenPercent);
    // No discount and 0 % are the same amount: proposals from before stay valid.
    expect(await digestOf(0)).toBe(await digestOf());
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  AgentPolicyTier,
  AgentProposalStatus,
  Prisma,
  WorkshopEstimateStatus,
  type AgentProposal,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  loadOrderImpacts,
  type OrderImpactSource,
} from './agent-proposal-order-impact.js';
import { createMockProposal, tenantId } from './agent-proposal.spec.support.js';

const prisma = {
  site: { findFirst: vi.fn(async () => null) },
  financeSettings: { findFirst: vi.fn(async () => null) },
  revenueGroup: { findMany: vi.fn(async () => []) },
} as unknown as PrismaService;

const orderLine = (id: string, description: string, price: string) => ({
  id,
  type: 'PART',
  item_no: 'MISC',
  description,
  quantity: new Prisma.Decimal(1),
  unit_price: new Prisma.Decimal(price),
  gross_unit_price: null,
  part_execution_status: null as string | null,
  package_version_id: null,
  cost_bearer: null,
  customer_share_pct: null,
});

const version = (
  status: WorkshopEstimateStatus,
  validUntil: Date | null = null,
) => ({
  status,
  valid_until: validUntil,
  snapshot: {
    totals: { total_gross: '502.08', document_amounts: true },
    lines: [{ source_line_id: 'l-1' }, { source_line_id: 'l-2' }],
  },
});

/** Net 418,40 = gross 502,08, like WO-2026-0063 in the ticket. */
function order(
  versions: unknown[],
  lines = [
    orderLine('l-1', 'Bremsbeläge erneuern', '413.90'),
    orderLine('l-2', 'Prüfplakette Ersatz', '4.50'),
  ],
): OrderImpactSource {
  return {
    id: 'wo-1',
    site_id: 'site-1',
    tasks: [
      {
        id: 'task-1',
        createdAt: new Date(),
        cost_bearer: null,
        line_items: lines,
      },
    ],
    estimates: versions.length ? [{ versions }] : [],
  } as unknown as OrderImpactSource;
}

const proposal = (
  id: string,
  description: string,
  cents: number,
  overrides: Partial<AgentProposal> = {},
) =>
  createMockProposal({
    id,
    payload_json: {
      workshop_order_id: 'wo-1',
      line_item: {
        description,
        type: 'PART',
        quantity: 1,
        unit_price_cents: cents,
      },
    },
    ...overrides,
  }) as AgentProposal;

const DISCS = proposal('p-1', 'Bremsscheiben', 17980);
const STICKER = proposal('p-2', '  prüfplakette   ERSATZ ', 450);

describe('loadOrderImpacts (AUT-2802)', () => {
  it('WHEN the estimate is sent THEN it returns its total and the new total with all open lines', async () => {
    const { estimates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([version(WorkshopEstimateStatus.SENT)])],
      [DISCS, STICKER],
    );

    expect(estimates.get('wo-1')).toEqual({
      status: 'SENT',
      estimate_gross: '502.08',
      new_gross: '723.24',
      over_threshold: false,
    });
  });

  it('WHEN the estimate is approved and the new total passes the threshold THEN it is flagged', async () => {
    const { estimates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([version(WorkshopEstimateStatus.APPROVED)])],
      [DISCS],
    );

    expect(estimates.get('wo-1')).toMatchObject({
      status: 'APPROVED',
      new_gross: '717.84',
      over_threshold: true,
    });
  });

  it('WHEN an approved estimate stays below the threshold THEN it is not flagged', async () => {
    const { estimates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([version(WorkshopEstimateStatus.APPROVED)])],
      [STICKER],
    );

    expect(estimates.get('wo-1')).toMatchObject({
      new_gross: '507.48',
      over_threshold: false,
    });
  });

  it('WHEN the order already holds the same description THEN only that proposal is a duplicate', async () => {
    const { duplicates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([])],
      [DISCS, STICKER],
    );

    expect([...duplicates]).toEqual(['p-2']);
  });

  it('WHEN the existing line is cancelled THEN it is no duplicate', async () => {
    const cancelled = {
      ...orderLine('l-2', 'Prüfplakette Ersatz', '4.50'),
      part_execution_status: 'CANCELLED',
    };

    const { duplicates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([], [cancelled])],
      [STICKER],
    );

    expect(duplicates.size).toBe(0);
  });

  it('WHEN a line is HUMAN_ONLY THEN the new total leaves it out', async () => {
    const { estimates } = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([version(WorkshopEstimateStatus.SENT)])],
      [
        DISCS,
        proposal('p-3', 'Kulanz', 10000, { tier: AgentPolicyTier.HUMAN_ONLY }),
      ],
    );

    expect(estimates.get('wo-1')?.new_gross).toBe('717.84');
  });

  it('WHEN there is no estimate, or the sent one is overdue THEN no estimate impact', async () => {
    const overdue = version(
      WorkshopEstimateStatus.SENT,
      new Date(Date.now() - 60_000),
    );

    for (const versions of [[], [overdue]]) {
      const { estimates } = await loadOrderImpacts(
        prisma,
        tenantId,
        [order(versions)],
        [DISCS],
      );
      expect(estimates.size).toBe(0);
    }
  });

  it('WHEN several orders of one site are listed THEN each setting is read once', async () => {
    const findSite = vi.fn(async () => null);
    const findSettings = vi.fn(async () => null);
    const counting = {
      site: { findFirst: findSite },
      financeSettings: { findFirst: findSettings },
      revenueGroup: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;
    const orderIds = ['wo-1', 'wo-2', 'wo-3'];

    const { estimates } = await loadOrderImpacts(
      counting,
      tenantId,
      orderIds.map((id) => ({
        ...order([version(WorkshopEstimateStatus.APPROVED)]),
        id,
      })),
      orderIds.map(
        (id) =>
          createMockProposal({
            id: `p-${id}`,
            payload_json: {
              workshop_order_id: id,
              line_item: {
                description: 'Bremsscheiben',
                quantity: 1,
                unit_price_cents: 17980,
              },
            },
          }) as AgentProposal,
      ),
    );

    expect([...estimates.keys()]).toEqual(orderIds);
    // Per site, not per order: the shop supplies and the VAT rate (AUT-4343) read each of them once.
    expect(findSite).toHaveBeenCalledTimes(2);
    expect(findSettings).toHaveBeenCalledTimes(2);
  });

  it('WHEN no proposal is pending THEN nothing is reported', async () => {
    const result = await loadOrderImpacts(
      prisma,
      tenantId,
      [order([version(WorkshopEstimateStatus.SENT)])],
      [
        proposal('p-2', 'Prüfplakette Ersatz', 450, {
          status: AgentProposalStatus.EXECUTED,
        }),
      ],
    );

    expect(result.estimates.size + result.duplicates.size).toBe(0);
  });
});

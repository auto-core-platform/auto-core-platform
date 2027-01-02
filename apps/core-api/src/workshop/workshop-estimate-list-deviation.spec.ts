import { describe, expect, it, vi } from 'vitest';
import { atEstimatePricing } from '../invoices/line-tax-rate.spec.support.js';
import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  computeEstimateDeviation,
  findDeviatingVersionIds,
  loadEstimateDeviations,
} from './workshop-estimate-list-deviation.js';
import {
  buildWorkshopEstimateLines,
  buildWorkshopEstimateTotals,
  collectEstimateSourceLines,
} from './workshop-estimate-lines.helpers.js';
import type { SentEstimateContent } from './workshop-estimate-sent-change.js';
import type { SiteEstimateVersionListRow } from './workshop-estimate-version-site-list.read.types.js';

const D = (value: string) => new Prisma.Decimal(value);
const SCOPE = { tenantId: 'tenant-1', siteId: 'site-1' };

describe('computeEstimateDeviation', () => {
  const base = { approvedGross: D('331.20'), thresholdPct: '15' };

  // Same states as the estimate card test (WorkshopEstimateCard.test.tsx, "list and card agree").
  it.each([
    ['not notified', '456.00', null, true],
    [
      'agreed to the current total',
      '456.00',
      { notified_at: new Date(), notified_amount_gross: D('456.00') },
      false,
    ],
    [
      'total rose after the notice',
      '500.00',
      { notified_at: new Date(), notified_amount_gross: D('456.00') },
      true,
    ],
    ['new lines only, within the threshold', '331.20', null, false],
  ])('list flag for %s', (_name, current, overrun, deviates) => {
    expect(
      computeEstimateDeviation({
        ...base,
        currentGross: D(current),
        overrun,
      }).deviates,
    ).toBe(deviates);
  });

  it('flags a total over the threshold when the customer was not told', () => {
    expect(
      computeEstimateDeviation({
        ...base,
        currentGross: D('456.00'),
        overrun: null,
      }),
    ).toEqual({
      current_total_gross: '456.00',
      deviation_pct: '37.7',
      deviates: true,
      changed_since_send: false,
      draft_preview_total_gross: null,
      draft_line_count: null,
    });
  });

  it('shows the deviation but does not flag it once the customer was told this total', () => {
    const result = computeEstimateDeviation({
      ...base,
      currentGross: D('456.00'),
      overrun: { notified_at: new Date(), notified_amount_gross: D('456.00') },
    });
    expect(result).toMatchObject({ deviation_pct: '37.7', deviates: false });
  });

  it('flags again when the total moved after the notice', () => {
    expect(
      computeEstimateDeviation({
        ...base,
        currentGross: D('500.00'),
        overrun: {
          notified_at: new Date(),
          notified_amount_gross: D('456.00'),
        },
      }).deviates,
    ).toBe(true);
  });

  it('does not flag a total within the threshold', () => {
    expect(
      computeEstimateDeviation({
        ...base,
        currentGross: D('360.00'),
        overrun: null,
      }),
    ).toEqual({
      current_total_gross: '360.00',
      deviation_pct: '8.7',
      deviates: false,
      changed_since_send: false,
      draft_preview_total_gross: null,
      draft_line_count: null,
    });
  });

  it('has no percentage for a zero approved total', () => {
    expect(
      computeEstimateDeviation({
        ...base,
        approvedGross: D('0'),
        currentGross: D('10'),
        overrun: null,
      }),
    ).toEqual({
      current_total_gross: '10.00',
      deviation_pct: null,
      deviates: false,
      changed_since_send: false,
      draft_preview_total_gross: null,
      draft_line_count: null,
    });
  });
});

function row(
  id: string,
  status: WorkshopEstimateStatus,
): SiteEstimateVersionListRow {
  return {
    id,
    status,
    total_gross: D('331.20'),
    overrun: null,
    estimate: { workshop_order_id: `order-${id}` },
  } as unknown as SiteEstimateVersionListRow;
}

describe('loadEstimateDeviations', () => {
  it('reads the orders of the approved rows in tenant and site and prices their lines', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'order-a',
        tasks: [
          {
            id: 't1',
            line_items: [
              {
                id: 'l1',
                type: WorkshopLineItemType.LABOR,
                item_no: 'AW',
                description: 'Arbeit',
                quantity: D('1'),
                unit_price: D('380.00'),
                part_execution_status: null,
                package_version_id: null,
              },
            ],
          },
        ],
      },
    ]);
    const result = await loadEstimateDeviations(
      { findMany } as never,
      SCOPE,
      [
        row('a', WorkshopEstimateStatus.APPROVED),
        row('b', WorkshopEstimateStatus.SENT),
      ],
      '15',
      atEstimatePricing(),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          id: { in: ['order-a'] },
        },
      }),
    );
    expect([...result.keys()]).toEqual(['a']);
    expect(result.get('a')).toMatchObject({
      current_total_gross: '456.00',
      deviates: true,
    });
  });

  it('prices a draft with the current order lines and counts them', async () => {
    const line = {
      id: 'l1',
      type: WorkshopLineItemType.LABOR,
      item_no: 'AW',
      description: 'Arbeit',
      quantity: D('1'),
      unit_price: D('380.00'),
      part_execution_status: null,
      package_version_id: null,
    };
    const findMany = vi.fn().mockResolvedValue([
      { id: 'order-d', tasks: [{ id: 't1', line_items: [line] }] },
      { id: 'order-e', tasks: [{ id: 't2', line_items: [] }] },
    ]);
    const result = await loadEstimateDeviations(
      { findMany } as never,
      SCOPE,
      [
        row('d', WorkshopEstimateStatus.DRAFT),
        row('e', WorkshopEstimateStatus.DRAFT),
      ],
      '15',
      atEstimatePricing(),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          id: { in: ['order-d', 'order-e'] },
        },
      }),
    );
    expect(result.get('d')).toMatchObject({
      draft_preview_total_gross: '456.00',
      draft_line_count: 1,
      current_total_gross: null,
    });
    expect(result.get('e')).toMatchObject({
      draft_preview_total_gross: '0.00',
      draft_line_count: 0,
    });
  });

  it('skips the read when no row is approved or a draft', async () => {
    const findMany = vi.fn();
    const result = await loadEstimateDeviations(
      { findMany } as never,
      SCOPE,
      [row('b', WorkshopEstimateStatus.SENT)],
      '15',
      atEstimatePricing(),
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });
});

describe('loadEstimateDeviations for sent versions (AUT-3878)', () => {
  const orderLine = {
    id: 'l1',
    type: WorkshopLineItemType.LABOR,
    item_no: 'AW',
    description: 'Arbeit',
    quantity: D('2'),
    unit_price: D('100.00'),
    part_execution_status: null,
    package_version_id: null,
  };
  const sentSnapshot = (): SentEstimateContent => {
    const lines = buildWorkshopEstimateLines(
      collectEstimateSourceLines([{ line_items: [orderLine] } as never]),
      atEstimatePricing(),
    );
    return {
      lines,
      totals: {
        total_gross: buildWorkshopEstimateTotals(lines).total_gross,
        document_amounts: true,
      },
    };
  };
  const load = async (
    lineNow: object,
    orderStatus: WorkshopOrderStatus = WorkshopOrderStatus.IN_PROGRESS,
  ) => {
    const versionsFindMany = vi
      .fn()
      .mockResolvedValue([{ id: 'b', snapshot: sentSnapshot() }]);
    const result = await loadEstimateDeviations(
      {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'order-b',
            status: orderStatus,
            tasks: [{ id: 't1', line_items: [lineNow] }],
          },
        ]),
      } as never,
      SCOPE,
      [row('b', WorkshopEstimateStatus.SENT)],
      '15',
      atEstimatePricing(),
      { findMany: versionsFindMany },
    );
    expect(versionsFindMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['b'] } },
      select: { id: true, snapshot: true, declined_task_ids: true },
    });
    return result.get('b');
  };

  it('marks a sent version whose order total changed', async () => {
    await expect(
      load({ ...orderLine, quantity: D('3') }),
    ).resolves.toMatchObject({ changed_since_send: true, deviates: false });
  });

  it('marks changed quantity and price at the same total', async () => {
    await expect(
      load({ ...orderLine, quantity: D('1'), unit_price: D('200.00') }),
    ).resolves.toMatchObject({ changed_since_send: true });
  });

  it('does not mark an order that matches again, even with a new line id', async () => {
    await expect(load({ ...orderLine, id: 'l2' })).resolves.toBeUndefined();
  });

  it('does not mark an invoiced order', async () => {
    await expect(
      load({ ...orderLine, quantity: D('3') }, WorkshopOrderStatus.INVOICED),
    ).resolves.toBeUndefined();
  });
});

describe('findDeviatingVersionIds', () => {
  it('asks for over-threshold records of the tenant without a notice of the current total', async () => {
    const detected = Symbol('detected_total_gross');
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { workshop_estimate_version_id: 'v1' },
        { workshop_estimate_version_id: 'v2' },
      ]);
    const prisma = {
      workshopEstimateOverrun: {
        findMany,
        fields: { detected_total_gross: detected },
      },
    };
    await expect(
      findDeviatingVersionIds(prisma as never, SCOPE),
    ).resolves.toEqual(['v1', 'v2']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          version: {
            status: WorkshopEstimateStatus.APPROVED,
            estimate: {
              site_id: 'site-1',
              workshop_order: { status: { not: WorkshopOrderStatus.INVOICED } },
            },
          },
          total_over_threshold: true,
          OR: [
            { notified_at: null },
            { NOT: { notified_amount_gross: { equals: detected } } },
          ],
        },
      }),
    );
  });
});

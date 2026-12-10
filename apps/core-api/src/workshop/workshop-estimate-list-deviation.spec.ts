import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  computeEstimateDeviation,
  loadEstimateDeviations,
} from './workshop-estimate-list-deviation.js';
import type { SiteEstimateVersionListRow } from './workshop-estimate-version-site-list.read.types.js';

const D = (value: string) => new Prisma.Decimal(value);
const SCOPE = { tenantId: 'tenant-1', siteId: 'site-1' };

describe('computeEstimateDeviation', () => {
  const base = { approvedGross: D('331.20'), thresholdPct: '15' };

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
    const findMany = jest.fn().mockResolvedValue([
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

  it('skips the read when no row is approved', async () => {
    const findMany = jest.fn();
    const result = await loadEstimateDeviations(
      { findMany } as never,
      SCOPE,
      [row('b', WorkshopEstimateStatus.SENT)],
      '15',
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { projectPublicEstimate } from './public-estimate-approval/public-estimate-approval.projection.js';
import {
  netUnitPrice,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import { estimateLineValues } from './workshop-estimate-pdf.content.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

const line = {
  source_line_id: 'line-1',
  type: 'PART',
  item_no: 'PAD-1',
  description: 'Brake pad',
  quantity: '100.000',
  unit_price: '10.00',
  discount_percent: '12.20',
  tax_rate: '20.00',
  net: '878.05',
  tax: '175.61',
  gross: '1053.66',
} as WorkshopEstimateLine;

const publicLine = (hidden: boolean) =>
  projectPublicEstimate({
    document: {},
    seller: {},
    customer: {},
    vehicle: {},
    order: {},
    lines: [line],
    totals: {},
    legal: {},
    ...(hidden ? { hide_parts_discount: true } : {}),
  } as unknown as WorkshopEstimateSnapshot).lines[0];

describe('estimate with a parts discount (AUT-4354, case 27)', () => {
  it('works the hidden discount into the unit price, to four decimals', () => {
    expect(netUnitPrice(line)).toBe('8.7805');

    const hidden = estimateLineValues(line, false, null, true);
    expect(hidden.description).toBe('Brake pad');
    expect(hidden.figures[1]).toContain('8,7805');
    expect(publicLine(true)).toMatchObject({ unit_price: '8.7805' });
    expect(publicLine(true)).not.toHaveProperty('discount_percent');
  });

  it('prints price and discount while the discount is shown', () => {
    const shown = estimateLineValues(line, false, null, false);
    expect(shown.description).toContain('12,2 % Rabatt');
    expect(shown.figures[1]).toContain('10,00');
    expect(publicLine(false)).toMatchObject({
      unit_price: '10.00',
      discount_percent: '12.20',
    });
  });
});

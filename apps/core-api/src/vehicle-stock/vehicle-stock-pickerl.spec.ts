import { describe, expect, it } from '@jest/globals';
import { withStockPickerl } from './vehicle-stock-pickerl.js';

const NOW = new Date('2026-05-10T12:00:00.000Z');
const record = {
  inspected_on: new Date('2026-05-01T00:00:00.000Z'),
  plaketten_valid_until_year: 2027,
  plaketten_valid_until_month: 5,
};

describe('withStockPickerl', () => {
  it('computes the due month from the records and drops the rows', () => {
    const result = withStockPickerl(
      {
        id: 'v1',
        inspection_records: [record],
        hu_au_applies: false,
        hu_au_due_date: null,
      },
      NOW,
    );

    expect(result.pickerl_due).toMatchObject({
      due_month: '2027-05',
      status: 'OK',
    });
    expect(result).not.toHaveProperty('inspection_records');
  });

  it('reports unknown when the vehicle is flagged as forced unknown', () => {
    const result = withStockPickerl(
      {
        inspection_records: [record],
        pickerl_forced_unknown: true,
        hu_au_applies: false,
        hu_au_due_date: null,
      },
      NOW,
    );

    expect(result.pickerl_due.status).toBe('UNKNOWN');
  });
});

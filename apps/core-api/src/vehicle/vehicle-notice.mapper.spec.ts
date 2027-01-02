import { describe, expect, it } from 'vitest';
import { splitOpenNotices } from './vehicle-notice.mapper.js';

const base = {
  body: null,
  due_date: null,
  due_mileage: null,
  external_ref: null,
  source: 'MANUAL',
  resolved_workshop_order_id: null,
};

describe('splitOpenNotices', () => {
  it('keeps service schedules apart from the notices of the intake banner', () => {
    const result = splitOpenNotices([
      { ...base, id: 'a', type: 'SERVICE_DUE', title: 'Service' },
      {
        ...base,
        id: 'b',
        type: 'CAMPAIGN',
        title: 'Campaign',
        external_ref: 'C-1',
      },
      {
        ...base,
        id: 'c',
        type: 'WARNING',
        title: 'Warning',
        resolved_workshop_order_id: 'o-1',
      },
    ] as never);

    expect(result.open_due_dates.map((row) => row.id)).toEqual(['a']);
    expect(result.open_notices.map((row) => row.id)).toEqual(['b', 'c']);
    expect(result.open_notices[1].workshop_order_id).toBe('o-1');
  });

  it('returns two empty lists for no notices', () => {
    expect(splitOpenNotices([])).toEqual({
      open_due_dates: [],
      open_notices: [],
    });
  });
});

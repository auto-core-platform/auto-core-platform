import { diffDraftLines } from './invoice-draft-staleness.helpers.js';

const item = (id: string | null, description: string, unit = 100) => ({
  workshop_task_line_item_id: id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
  is_shop_supplies: false,
});

const line = (id: string, description: string, unit = 100) => ({
  id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
});

describe('diffDraftLines', () => {
  it('reports no change when draft and order lines match', () => {
    expect(diffDraftLines([item('a', 'Labor')], [line('a', 'Labor')])).toEqual({
      added: [],
      removed: [],
      changed: [],
    });
  });

  it('reports added, removed and changed lines', () => {
    const changes = diffDraftLines(
      [item('a', 'Labor'), item('b', 'Old part')],
      [line('a', 'Labor', 120), line('c', 'Loaner car', 50)],
    );
    expect(changes).toEqual({
      added: ['Loaner car'],
      removed: ['Old part'],
      changed: ['Labor'],
    });
  });
});

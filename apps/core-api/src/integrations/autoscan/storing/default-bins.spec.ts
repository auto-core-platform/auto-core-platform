import { describe, expect, it } from 'vitest';
import { pickDefaultBins, type BinLocation } from './default-bins.js';

const loc = (id: string, parent: string | null): BinLocation => ({
  id,
  parent_id: parent,
  code: id.toUpperCase(),
  name: `Bin ${id}`,
});

const locations = [
  loc('wh-a', null),
  loc('wh-b', null),
  loc('shelf', 'wh-a'),
  loc('r12', 'shelf'),
  loc('b1', 'wh-b'),
];

describe('pickDefaultBins', () => {
  it('picks per article the default of the requested warehouse, else the site-wide one', () => {
    const bins = pickDefaultBins(
      [
        {
          catalog_item_id: 'i1',
          warehouse_root_id: 'wh-a',
          location_id: 'r12',
        },
        { catalog_item_id: 'i2', warehouse_root_id: null, location_id: 'b1' },
        { catalog_item_id: 'i2', warehouse_root_id: 'wh-b', location_id: 'b1' },
        { catalog_item_id: 'i3', warehouse_root_id: 'wh-b', location_id: 'b1' },
      ],
      locations,
      'wh-a',
    );

    expect(bins.get('i1')).toEqual({ code: 'R12', name: 'Bin r12' });
    // The site-wide default lies in another warehouse: ignored for this request.
    expect(bins.has('i2')).toBe(false);
    expect(bins.has('i3')).toBe(false);
  });

  it('uses only site-wide defaults without a warehouse root and ignores unknown bins', () => {
    const bins = pickDefaultBins(
      [
        { catalog_item_id: 'i1', warehouse_root_id: null, location_id: 'b1' },
        { catalog_item_id: 'i2', warehouse_root_id: null, location_id: 'gone' },
      ],
      locations,
      null,
    );

    expect([...bins.keys()]).toEqual(['i1']);
  });
});

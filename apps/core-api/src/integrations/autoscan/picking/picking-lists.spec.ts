import { describe, expect, it } from 'vitest';
import {
  groupPickingLists,
  openPickingLists,
  type PickingRow,
} from './picking-lists.js';

const row = (overrides: Partial<PickingRow> = {}): PickingRow => ({
  id: 'a1',
  setNumber: 'TS-000001',
  setLabel: 'Winter 205/55',
  rackCode: 'R-1',
  rackName: 'Rack 1',
  binLabel: 'B1',
  plate: 'W-1234X',
  orderNumber: 'WO-1',
  startsAt: '2026-12-11T09:00:00.000Z',
  time: '10:00',
  pickedAt: null,
  date: '2026-12-11',
  warehouseCode: 'WH-1',
  warehouseName: 'Tyre hotel',
  ...overrides,
});
const dates = { today: '2026-12-11', next: '2026-12-14' };

describe('picking lists (AUT-2441)', () => {
  it('keeps today and the next working day apart, per warehouse', () => {
    const lists = groupPickingLists(
      [
        row({ id: 'a', date: '2026-12-14', warehouseCode: 'WH-1' }),
        row({ id: 'b', date: '2026-12-11', warehouseCode: 'WH-2' }),
        row({ id: 'c', date: '2026-12-11', warehouseCode: 'WH-1' }),
        row({ id: 'd', date: '2026-12-12' }),
      ],
      dates,
    );
    expect(lists.map((l) => [l.number, l.kind])).toEqual([
      ['DO:2026-12-11:WH-1', 'today'],
      ['DO:2026-12-11:WH-2', 'today'],
      ['DO:2026-12-14:WH-1', 'next'],
    ]);
  });

  it('orders lines by rack, bin, time and id and counts picked sets', () => {
    const [list] = groupPickingLists(
      [
        row({ id: 'z', rackCode: 'R-2' }),
        row({ id: 'y', rackCode: 'R-1', binLabel: 'B2' }),
        row({
          id: 'x',
          rackCode: 'R-1',
          binLabel: 'B1',
          startsAt: '2026-12-11T10:00:00.000Z',
        }),
        row({
          id: 'w',
          rackCode: 'R-1',
          binLabel: 'B1',
          pickedAt: '2026-12-11T08:00:00.000Z',
        }),
      ],
      dates,
    );
    expect(list.lines.map((l) => l.id)).toEqual(['w', 'x', 'y', 'z']);
    expect(list.picked).toBe(1);
  });

  it('drops a fully picked list from the open lists only', () => {
    const lists = groupPickingLists(
      [
        row({ id: 'a', pickedAt: '2026-12-11T08:00:00.000Z' }),
        row({ id: 'b', warehouseCode: 'WH-2', pickedAt: null }),
      ],
      dates,
    );
    expect(lists).toHaveLength(2);
    expect(openPickingLists(lists).map((l) => l.number)).toEqual([
      'DO:2026-12-11:WH-2',
    ]);
  });

  it('has no list for no rows', () => {
    expect(groupPickingLists([], dates)).toEqual([]);
  });
});

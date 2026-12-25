import {
  groupLines,
  isFullyConfirmed,
  isNotAtSupplier,
  isPerFileOrder,
  snapshotOf,
  type OrderLineRef,
  type SettingRef,
} from './order-file.lines.js';

const line = (id: string, brandId: number | null): OrderLineRef => ({
  id,
  lineNumber: 1,
  brandId,
  brandName: null,
  partNumber: `P-${id}`,
  quantity: '1',
});
const setting = (
  id: string,
  brand_id: number | null,
  method: SettingRef['method'] = 'FILE',
): SettingRef => ({ id, brand_id, method });

describe('order file lines', () => {
  it('prefers the brand setting, falls back to the default and lists lines without either', () => {
    const lines = [line('a', 1), line('b', 2), line('c', null)];

    const withDefault = groupLines(lines, [
      setting('s1', 1),
      setting('d', null),
    ]);
    expect(
      withDefault.groups.map((g) => [g.setting.id, g.lines.map((l) => l.id)]),
    ).toEqual([
      ['s1', ['a']],
      ['d', ['b', 'c']],
    ]);
    expect(groupLines(lines, [setting('s1', 1)]).unassigned).toHaveLength(2);
  });

  it('keeps e-mail suppliers on the classic flow', () => {
    const lines = [line('a', 1)];
    for (const settings of [[], [setting('d', null, 'EMAIL')]]) {
      expect(isPerFileOrder(groupLines(lines, settings), settings)).toBe(false);
    }
    const file = [setting('s', 2)];
    expect(isPerFileOrder(groupLines(lines, file), file)).toBe(true);
  });

  it('flags changes after an upload and is only complete when every group is confirmed', () => {
    const one = { settingId: 'a', snapshot: snapshotOf([line('1', 1)], null) };
    const two = { settingId: 'b', snapshot: snapshotOf([line('2', 2)], null) };
    const upload = { setting_id: 'a', snapshot: one.snapshot };

    expect(isFullyConfirmed([one, two], [upload], 0)).toBe(false);
    expect(isNotAtSupplier([one, two], [upload], false)).toBe(false);
    expect(isNotAtSupplier([one, two], [upload], true)).toBe(true);
    const changed = {
      ...one,
      snapshot: snapshotOf([{ ...line('1', 1), quantity: '2' }], null),
    };
    expect(isNotAtSupplier([changed], [upload], false)).toBe(true);
    expect(isNotAtSupplier([], [upload], false)).toBe(true);
    expect(isFullyConfirmed([one], [upload], 0)).toBe(true);
    expect(isFullyConfirmed([one], [upload], 1)).toBe(false);
  });
});

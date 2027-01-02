import { describe, expect, it } from 'vitest';
import {
  groupLines,
  isFullyConfirmed,
  isNotAtSupplier,
  isPerFileOrder,
  snapshotOf,
  uploadStateOf,
  wasSentClassically,
  type OrderLineRef,
  type SettingRef,
  type Upload,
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

  const order = { orderType: null };
  const upload = (
    setting_id: string,
    lines: OrderLineRef[],
    confirmed = 1,
  ): Upload => ({
    setting_id,
    snapshot: snapshotOf(lines, null),
    confirmedAt: new Date(confirmed),
    portalOrderNumber: null,
  });
  const snapshotLines = (lines: OrderLineRef[]) =>
    snapshotOf(lines, null).lines;
  const one = line('1', 1);
  const two = line('2', 2);
  const changedOne = { ...one, quantity: '2' };

  it('flags changes after an upload and is only complete when every line is confirmed', () => {
    const uploads = [upload('a', [one])];
    const both = snapshotLines([one, two]);

    expect(isFullyConfirmed(both, order, uploads, 0)).toBe(false);
    expect(isNotAtSupplier(both, order, uploads, false)).toBe(false);
    expect(isNotAtSupplier(both, order, uploads, true)).toBe(true);
    expect(
      isNotAtSupplier(snapshotLines([changedOne]), order, uploads, false),
    ).toBe(true);
    expect(isNotAtSupplier([], order, uploads, false)).toBe(true);
    expect(isFullyConfirmed(snapshotLines([one]), order, uploads, 0)).toBe(
      true,
    );
    expect(isFullyConfirmed(snapshotLines([one]), order, uploads, 1)).toBe(
      false,
    );
  });

  it('keeps lines confirmed when they move to another setting', () => {
    const uploads = [upload('default', [one, two])];
    const ids = new Set(['1', '2']);
    const moved = uploadStateOf('brand', snapshotOf([two], null), uploads, ids);

    expect(moved).toMatchObject({
      changed: false,
      ordered: true,
      confirmed: true,
      uploadedAt: new Date(1),
    });
    expect(
      isNotAtSupplier(snapshotLines([one, two]), order, uploads, true),
    ).toBe(false);
  });

  it('takes the newest confirmation of a line', () => {
    const uploads = [
      upload('brand', [changedOne], 2),
      upload('default', [one], 1),
    ];
    expect(
      isNotAtSupplier(snapshotLines([changedOne]), order, uploads, true),
    ).toBe(false);
  });

  it('counts an order sent without confirmation as at the supplier', () => {
    expect(wasSentClassically('SENT', 0)).toBe(true);
    expect(wasSentClassically('COMPLETED', 0)).toBe(true);
    expect(wasSentClassically('DRAFT', 0)).toBe(false);
    expect(wasSentClassically('SENT', 1)).toBe(false);
  });
});

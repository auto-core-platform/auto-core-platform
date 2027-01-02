import { describe, expect, it } from 'vitest';
import { pickDefaultLocationId } from './default-location.resolver.js';

const ROOT_W = 'warehouse-w';
const ROOT_X = 'warehouse-x';

describe('pickDefaultLocationId', () => {
  const roots = new Map<string, string | null>([
    ['bin-w', ROOT_W],
    ['bin-w2', ROOT_W],
    ['bin-x', ROOT_X],
    ['bin-orphan', null],
  ]);

  it('returns the default of the requested warehouse when a site-wide default exists too', () => {
    const rows = [
      { warehouse_root_id: null, location_id: 'bin-x' },
      { warehouse_root_id: ROOT_W, location_id: 'bin-w' },
    ];
    expect(pickDefaultLocationId(rows, ROOT_W, roots)).toBe('bin-w');
  });

  it('falls back to the site-wide default inside the requested warehouse', () => {
    const rows = [{ warehouse_root_id: null, location_id: 'bin-w2' }];
    expect(pickDefaultLocationId(rows, ROOT_W, roots)).toBe('bin-w2');
  });

  it('ignores a site-wide default that lies outside the requested warehouse', () => {
    const rows = [{ warehouse_root_id: null, location_id: 'bin-x' }];
    expect(pickDefaultLocationId(rows, ROOT_W, roots)).toBeNull();
  });

  it('ignores a warehouse default whose bin moved to another warehouse', () => {
    const rows = [{ warehouse_root_id: ROOT_W, location_id: 'bin-x' }];
    expect(pickDefaultLocationId(rows, ROOT_W, roots)).toBeNull();
  });

  it('uses only the site-wide default without a requested warehouse', () => {
    const rows = [
      { warehouse_root_id: ROOT_W, location_id: 'bin-w' },
      { warehouse_root_id: null, location_id: 'bin-x' },
    ];
    expect(pickDefaultLocationId(rows, null, roots)).toBe('bin-x');
    expect(pickDefaultLocationId([rows[0]], null, roots)).toBeNull();
  });
});

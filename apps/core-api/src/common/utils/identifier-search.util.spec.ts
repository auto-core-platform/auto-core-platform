import { normalizeIdentifier } from './identifier-search.util.js';

describe('normalizeIdentifier', () => {
  it.each([
    ['OF-1007-MAH', 'OF1007MAH'],
    ['OF 1007', 'OF1007'],
    ['06J-115-561-B', '06J115561B'],
    ['  of/1007.mah ', 'of1007mah'],
    ['Ölfilter 12', 'Ölfilter12'],
    ['--', ''],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeIdentifier(input)).toBe(expected);
  });
});

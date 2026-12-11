import { suggestFreeBinLabel } from './tyre-bin-occupancy.js';

describe('suggestFreeBinLabel', () => {
  it('starts at R-01 on an empty rack', () => {
    expect(suggestFreeBinLabel([])).toBe('R-01');
  });

  it('skips taken numbers and fills gaps', () => {
    expect(suggestFreeBinLabel(['R-01', 'R-02', 'R-04'])).toBe('R-03');
  });

  it('is case-insensitive and ignores empty or unnumbered labels', () => {
    expect(suggestFreeBinLabel(['r-01', null, 'OBEN'])).toBe('R-02');
  });

  it('follows the scheme of the most used labels', () => {
    expect(suggestFreeBinLabel(['A-1', 'A-2', 'R-01'])).toBe('A-03');
  });

  it('follows the scheme of the typed label', () => {
    expect(suggestFreeBinLabel(['A-1', 'R-01'], 'r-01')).toBe('R-02');
  });

  it('keeps the width of the existing labels', () => {
    expect(suggestFreeBinLabel(['F-001'])).toBe('F-002');
  });
});

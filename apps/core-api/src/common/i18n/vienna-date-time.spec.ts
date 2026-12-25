import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { formatViennaDateTime } from './vienna-date-time.js';

describe('formatViennaDateTime', () => {
  it('uses TT.MM.JJJJ, HH:mm with a four-digit year', () => {
    expect(formatViennaDateTime(new Date('2026-12-21T08:00:00.000Z'))).toBe(
      '21.12.2026, 09:00',
    );
  });

  it('uses the English form with a four-digit year', () => {
    expect(
      formatViennaDateTime(new Date('2026-12-21T08:00:00.000Z'), 'en'),
    ).toBe('21/12/2026, 09:00');
  });

  it('uses Vienna summer time', () => {
    expect(formatViennaDateTime(new Date('2026-07-01T07:05:00.000Z'))).toBe(
      '01.07.2026, 09:05',
    );
  });

  it('keeps dateStyle short out of search providers and the warranty PDF', () => {
    const root = join(import.meta.dirname, '..', '..');
    const searchDir = join(root, 'search', 'providers');
    const files = readdirSync(searchDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .map((f) => join(searchDir, f));
    files.push(join(root, 'warranty-claim', 'warranty-claim-pdf.content.ts'));
    for (const file of files) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/dateStyle:\s*'short'/);
    }
  });
});

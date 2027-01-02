import { describe, expect, it } from 'vitest';
import {
  isBackgroundImportCandidate,
  readImportSyncMaxFileBytes,
} from './import-limits.js';

describe('import limits', () => {
  it('treats files above the sync byte threshold as background candidates', () => {
    const syncBytes = readImportSyncMaxFileBytes();
    expect(
      isBackgroundImportCandidate({
        fileBytes: syncBytes + 1,
      }),
    ).toBe(true);
    expect(
      isBackgroundImportCandidate({
        fileBytes: syncBytes,
      }),
    ).toBe(false);
  });

  it('counts rows only for a type with a row limit (AUT-4904)', () => {
    const small = { fileBytes: 1 };
    expect(isBackgroundImportCandidate({ ...small, rowCount: 100_000 })).toBe(
      false,
    );
    const limited = { ...small, syncMaxRows: 20_000 };
    expect(isBackgroundImportCandidate({ ...limited, rowCount: 20_001 })).toBe(
      true,
    );
    expect(isBackgroundImportCandidate({ ...limited, rowCount: 20_000 })).toBe(
      false,
    );
    expect(isBackgroundImportCandidate(limited)).toBe(false);
  });
});

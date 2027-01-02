import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { WEB_PERMISSION_FIXTURE_FILES } from './web-permission-fixture-files.js';

describe('core-web permission fixtures', () => {
  it.each(Object.entries(WEB_PERMISSION_FIXTURE_FILES()))(
    'keeps %s in sync with the catalogue and the legacy adapter',
    (path, expected) => {
      // Fix with: (cd apps/core-api && npx tsx --tsconfig tsconfig.json scripts/generate-web-permission-fixtures.ts)
      expect(existsSync(path) ? readFileSync(path, 'utf8') : null).toBe(
        expected,
      );
    },
  );
});

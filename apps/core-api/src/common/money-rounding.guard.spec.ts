import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** AUT-4788: own money rounding in the API may only get fewer (the web side runs the same check in Vitest). */
const REPO = join(import.meta.dirname, '..', '..', '..', '..');

describe('money rounding guard', () => {
  it('the API has no own rounding beyond the baseline', () => {
    const result = spawnSync(
      process.execPath,
      [join(REPO, 'tools', 'check-money-rounding.mjs'), '--side', 'api'],
      { cwd: REPO, encoding: 'utf8' },
    );

    expect(`${result.stdout}${result.stderr}`).toContain(
      'money rounding check passed',
    );
    expect(result.status).toBe(0);
    // Parsing the API sources on a loaded CI runner takes longer than Vitest's 5 s default.
  }, 60_000);
});

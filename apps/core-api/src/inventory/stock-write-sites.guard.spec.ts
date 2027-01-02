import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** AUT-2553: only these files may write stock rows or ledger rows; each checks whole-unit quantities. */
const ALLOWED_WRITERS = new Set([
  'inventory/ledger.service.ts',
  'inventory/atp.service.ts',
  'sales/helpers/invoice-inventory.helpers.ts',
]);

const WRITE_PATTERN =
  /inventoryStock\.(create|createMany|update|updateMany|upsert)\b|UPDATE\s+inventory_stocks|inventoryTransaction\.(create|createMany|createManyAndReturn)\b/;

const SRC_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return relative(SRC_ROOT, path) === 'prisma' ? [] : sourceFiles(path);
    }
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('stock write sites (AUT-2553)', () => {
  it('writes stock and ledger rows only in the allowlisted files', () => {
    const writers = sourceFiles(SRC_ROOT)
      .filter((file) => WRITE_PATTERN.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC_ROOT, file).split(sep).join('/'))
      .sort();

    expect(writers.filter((file) => !ALLOWED_WRITERS.has(file))).toEqual([]);
  });
});

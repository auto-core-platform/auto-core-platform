import * as fs from 'node:fs';
import * as path from 'node:path';
import { ESLint, type Linter } from 'eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const REFERENCE_FILE = 'src/customer/customer.service.ts';
/** Files with approved rules of their own. Each needs its own positive and negative cases in a spec. */
const APPROVED = [
  'src/hr/hr-attendance-lock.ts',
  'src/inventory-count/inventory-count-posting.service.ts',
  'src/inventory/guarded-price-operation-locks.ts',
  'src/inventory/inventory-valuation.service.ts',
  'src/inventory/stock-move.service.ts',
  'src/prisma/fixtures/legacy-migration-purge-flag.ts',
  'src/prisma/locks/advisory-lock.ts',
  'src/prisma/system-prisma.types.ts',
  'src/purchase/purchase-order-create-savepoint.ts',
];

/** Apart from eslint-architecture.spec.ts, because it resolves the config of several thousand files. */
it('gives every application file the same ESLint rules', async () => {
  const eslint = new ESLint({ cwd: CORE_API_ROOT });
  const resolveRules = async (file: string) =>
    ((await eslint.calculateConfigForFile(file)) as Linter.Config | undefined)
      ?.rules;
  const expected = JSON.stringify(await resolveRules(REFERENCE_FILE));
  const files = fs
    .readdirSync(path.join(CORE_API_ROOT, 'src'), {
      encoding: 'utf8',
      recursive: true,
    })
    .filter((file) => /(?<!\.spec|\.spec\.support)\.ts$/.test(file))
    .map((file) => `src/${file.replaceAll('\\', '/')}`);
  const different: string[] = [];
  for (const file of files) {
    if (JSON.stringify(await resolveRules(file)) !== expected) {
      different.push(file);
    }
  }

  expect(files.length).toBeGreaterThan(1000);
  expect(different.sort()).toEqual(APPROVED);
}, 30_000);

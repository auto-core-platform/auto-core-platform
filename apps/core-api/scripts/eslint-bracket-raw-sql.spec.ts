import * as path from 'node:path';
import { ESLint, Linter } from 'eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const RULE = 'no-restricted-syntax';
const RAW_METHODS = [
  '$queryRaw',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
] as const;

const APPROVED_BRACKET_CASES: ReadonlyArray<readonly [string, string, string]> =
  [
    [
      'src/inventory-count/inventory-count-posting.service.ts',
      'lockStockRowsInOrder',
      '$queryRaw',
    ],
    [
      'src/inventory/guarded-price-operation-locks.ts',
      'boundExecuteRaw',
      '$executeRaw',
    ],
    [
      'src/inventory/guarded-price-operation-locks.ts',
      'boundQueryRaw',
      '$queryRaw',
    ],
    [
      'src/inventory/inventory-valuation.service.ts',
      'lockValuationRows',
      '$queryRaw',
    ],
    [
      'src/inventory/inventory-valuation.service.ts',
      'prepareAndLockBatch',
      '$executeRaw',
    ],
    ['src/inventory/stock-move.service.ts', 'lockStockRowsSorted', '$queryRaw'],
    [
      'src/prisma/fixtures/legacy-migration-purge-flag.ts',
      'enableLegacyMigrationPurgeFlag',
      '$executeRaw',
    ],
    [
      'src/prisma/system-prisma.types.ts',
      'createSystemPrismaTransactionClient',
      '$executeRaw',
    ],
    [
      'src/purchase/purchase-order-create-savepoint.ts',
      'postgresRunInSavepoint',
      '$executeRawUnsafe',
    ],
  ];

function bracketCall(method: string): string {
  return 'tx[' + JSON.stringify(method) + '](sql)';
}

describe('bracket-notation raw SQL ESLint overrides (S36)', () => {
  const eslint = new ESLint({ cwd: CORE_API_ROOT });
  const linter = new Linter();

  async function reportedLines(file: string, code: string) {
    const config = (await eslint.calculateConfigForFile(file)) as Linter.Config;
    const rules = { [RULE]: config.rules?.[RULE] ?? 0 };
    return linter
      .verify(code, { rules })
      .map(({ ruleId, severity }) => [ruleId, severity]);
  }

  it.each(APPROVED_BRACKET_CASES)(
    'allows %s#%s (%s) and blocks other methods or functions',
    async (file, fnName, method) => {
      const otherMethods = RAW_METHODS.filter(
        (candidate) => candidate !== method,
      );
      const allowedCode = `function ${fnName}(tx) { ${bracketCall(method)}; }`;
      const wrongMethodCode = `function ${fnName}(tx) { ${otherMethods.map(bracketCall).join('; ')}; }`;
      const wrongFunctionCode = `function other(tx) { ${bracketCall(method)}; }`;

      expect(await reportedLines(file, allowedCode)).toEqual([]);
      expect(await reportedLines(file, wrongMethodCode)).toHaveLength(
        otherMethods.length,
      );
      expect(await reportedLines(file, wrongFunctionCode)).toHaveLength(1);
    },
    30_000,
  );
});

// @ts-check
import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// AUT-65: Raw SQL bypasses tenant isolation. Allow only tagged templates on
// the transaction parameter of the approved advisory lock functions, plus the
// 7 audited legacy bracket-notation sites (S36).
/** @param {{execute?: string[], query?: string[], bracketExecute?: string[], bracketQuery?: string[], bracketExecuteUnsafe?: string[]}} [locks] */
function restrictedSyntax({
  execute = [],
  query = [],
  bracketExecute = [],
  bracketQuery = [],
  bracketExecuteUnsafe = [],
} = {}) {
  /** @param {string[]} names */
  const exceptLocks = (names) =>
    names
      .map(
        (name) =>
          `:not(FunctionDeclaration[id.name='${name}'] TaggedTemplateExpression > MemberExpression.tag[object.name='tx'])`,
      )
      .join('');
  /** @param {string[]} names */
  const exceptBracket = (names) =>
    names
      .map(
        (name) =>
          `:not(FunctionDeclaration[id.name='${name}'] MemberExpression[computed=true]):not(MethodDefinition[key.name='${name}'] MemberExpression[computed=true])`,
      )
      .join('');
  /** @param {string} name @param {string[]} lockNames @param {string[]} bracketNames @param {string} message */
  const rawSqlRule = (name, lockNames, bracketNames, message) => [
    {
      selector:
        `MemberExpression[property.name='${name}']` + exceptLocks(lockNames),
      message,
    },
    {
      selector:
        `MemberExpression[computed=true][property.value='${name}']` +
        exceptBracket(bracketNames),
      message,
    },
    {
      selector:
        `MemberExpression[computed=true][property.quasis.length=1][property.quasis.0.value.raw='${name}']` +
        exceptBracket(bracketNames),
      message,
    },
  ];
  return [
    ...rawSqlRule(
      '$queryRaw',
      query,
      bracketQuery,
      '[AUT-65] prisma.$queryRaw() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead. See docs/internal/05-Runbooks/prisma-raw-query-prohibition.md',
    ),
    ...rawSqlRule(
      '$queryRawUnsafe',
      [],
      [],
      '[AUT-65] prisma.$queryRawUnsafe() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead.',
    ),
    ...rawSqlRule(
      '$executeRaw',
      execute,
      bracketExecute,
      '[AUT-65] prisma.$executeRaw() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead. See docs/internal/05-Runbooks/prisma-raw-query-prohibition.md',
    ),
    ...rawSqlRule(
      '$executeRawUnsafe',
      [],
      bracketExecuteUnsafe,
      '[AUT-65] prisma.$executeRawUnsafe() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead.',
    ),
    {
      selector:
        "MemberExpression[object.name='systemPrisma'][property.name=/^(customer|vehicle|employee|workshopOrder|invoice|salesOrder|catalogItem|inventoryStock)$/]",
      message:
        '[AUT-135] SystemPrismaService cannot access tenant models. Use PrismaService so tenant isolation applies. See docs/internal/05-Runbooks/system-prisma-allowlist.md',
    },
    {
      selector:
        "MemberExpression[object.property.name='systemPrisma'][property.name=/^(customer|vehicle|employee|workshopOrder|invoice|salesOrder|catalogItem|inventoryStock)$/]",
      message:
        '[AUT-135] SystemPrismaService cannot access tenant models. Use PrismaService so tenant isolation applies. See docs/internal/05-Runbooks/system-prisma-allowlist.md',
    },
    {
      selector:
        "MemberExpression[object.property.name='client'][property.name='$transaction']",
      message:
        '[AUT-817] Direct calls to .client.$transaction are banned in application code. Use prisma.$transaction so the transaction runner propagates PrismaTransactionContext.',
    },
  ];
}

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  // Formatting is checked by `npm run format:check`. This only turns off rules that contradict it.
  eslintConfigPrettier,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      'no-restricted-syntax': ['error', ...restrictedSyntax()],
    },
  },
  // The raw SQL audit separately enforces the method and count per function.
  {
    files: ['src/prisma/locks/advisory-lock.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          execute: [
            'lockTextKey',
            'lockSharedTextKey',
            'lockIntPair',
            'lockNamespacedTextKey',
          ],
          query: ['tryLockTextKey'],
        }),
      ],
    },
  },
  {
    files: ['src/hr/hr-attendance-lock.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          execute: ['lockAttendanceOfEvent'],
        }),
      ],
    },
  },
  // S36: approved existing bracket-notation raw SQL sites (audited in tenant-isolation-raw-sql.spec.ts).
  {
    files: ['src/inventory-count/inventory-count-posting.service.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({ bracketQuery: ['lockStockRowsInOrder'] }),
      ],
    },
  },
  {
    files: ['src/inventory/guarded-price-operation-locks.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          bracketExecute: ['boundExecuteRaw'],
          bracketQuery: ['boundQueryRaw'],
        }),
      ],
    },
  },
  {
    files: ['src/inventory/inventory-valuation.service.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          bracketQuery: ['lockValuationRows'],
          bracketExecute: ['prepareAndLockBatch'],
        }),
      ],
    },
  },
  {
    files: ['src/inventory/stock-move.service.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({ bracketQuery: ['lockStockRowsSorted'] }),
      ],
    },
  },
  {
    files: ['src/prisma/fixtures/legacy-migration-purge-flag.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          bracketExecute: ['enableLegacyMigrationPurgeFlag'],
        }),
      ],
    },
  },
  {
    files: ['src/prisma/system-prisma.types.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          bracketExecute: ['createSystemPrismaTransactionClient'],
        }),
      ],
    },
  },
  {
    files: ['src/purchase/purchase-order-create-savepoint.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax({
          bracketExecuteUnsafe: ['postgresRunInSavepoint'],
        }),
      ],
    },
  },
  {
    files: [
      '**/*.spec.ts',
      '**/*.spec.support.ts',
      'test/**/*.ts',
      'prisma/**/*.ts',
      'scripts/**/*.ts',
      '*.ts',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-restricted-syntax': 'off',
    },
  },
);

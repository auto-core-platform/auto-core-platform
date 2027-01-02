// @ts-check
import eslint from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// AUT-65: Raw SQL bypasses tenant isolation. Allow only tagged templates on
// the transaction parameter of the approved advisory lock functions.
/** @param {{execute?: string[], query?: string[]}} [locks] */
function restrictedSyntax({ execute = [], query = [] } = {}) {
  /** @param {string[]} names */
  const exceptLocks = (names) =>
    names
      .map(
        (name) =>
          `:not(FunctionDeclaration[id.name='${name}'] TaggedTemplateExpression > MemberExpression.tag[object.name='tx'])`,
      )
      .join('');
  return [
    {
      selector:
        "MemberExpression[property.name='$queryRaw']" + exceptLocks(query),
      message:
        '[AUT-65] prisma.$queryRaw() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead. See docs/internal/05-Runbooks/prisma-raw-query-prohibition.md',
    },
    {
      selector: "MemberExpression[property.name='$queryRawUnsafe']",
      message:
        '[AUT-65] prisma.$queryRawUnsafe() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead.',
    },
    {
      selector:
        "MemberExpression[property.name='$executeRaw']" + exceptLocks(execute),
      message:
        '[AUT-65] prisma.$executeRaw() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead. See docs/internal/05-Runbooks/prisma-raw-query-prohibition.md',
    },
    {
      selector: "MemberExpression[property.name='$executeRawUnsafe']",
      message:
        '[AUT-65] prisma.$executeRawUnsafe() is banned in application code. It bypasses tenant isolation (ADR-0013). Use typed Prisma queries instead.',
    },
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

const USE_VITEST =
  "Unit specs run in Vitest: import this from 'vitest' (`vi` instead of `jest`). Only the E2E specs in test/ run in Jest.";
const JEST_GLOBALS = [
  ...['jest', 'describe', 'it', 'test', 'expect'],
  ...['beforeAll', 'beforeEach', 'afterAll', 'afterEach'],
].map((name) => ({ name, message: USE_VITEST }));

/** Jest habits that fail in Vitest or, worse, pass and test something else. */
const JEST_HABITS = [
  {
    selector: "TSQualifiedName[left.name='jest']",
    message: USE_VITEST,
  },
  {
    selector: [
      'CallExpression.body',
      'AssignmentExpression.body > CallExpression',
    ]
      .map(
        (result) =>
          `CallExpression[callee.name=/^before(Each|All)$/] > ArrowFunctionExpression > ${result}[callee.property.name=/^(mock[A-Z]|fn$|spyOn$)/]`,
      )
      .join(', '),
    message:
      'Put braces around the body: Vitest calls a function that a hook returns as its cleanup, and a mock is a function.',
  },
  {
    selector: ['> ArrayExpression', '> TSAsExpression > ArrayExpression']
      .map(
        (table) =>
          `CallExpression[callee.property.name='each'] ${table}:has(> ArrayExpression):has(> :not(ArrayExpression, SpreadElement))`,
      )
      .join(', '),
    message:
      'Wrap every row in an array: Vitest spreads each row that is an array, also when other rows are plain values.',
  },
  {
    selector:
      "CallExpression[callee.property.name='mockImplementation'][arguments.length=0]",
    message:
      'Pass a function, for example `() => undefined`: without one Vitest calls the original.',
  },
  {
    selector:
      "CallExpression[callee.name=/^(it|test)$/] > :function[params.0.name='done']",
    message: 'Return a promise: Vitest has no `done` callback.',
  },
];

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
  {
    files: ['src/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...JEST_GLOBALS],
      'no-restricted-imports': [
        'error',
        { paths: [{ name: '@jest/globals', message: USE_VITEST }] },
      ],
    },
  },
  {
    files: ['{src,scripts}/**/*.spec.ts', '{src,scripts}/**/*.spec.support.ts'],
    rules: { 'no-restricted-syntax': ['error', ...JEST_HABITS] },
  },
);

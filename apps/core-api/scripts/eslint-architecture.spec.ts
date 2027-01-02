import * as path from 'node:path';
import { ESLint, Linter } from 'eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const RULE = 'no-restricted-syntax';

const ERROR = 2;
const TENANT_MODELS = [
  'customer',
  'vehicle',
  'employee',
  'workshopOrder',
  'invoice',
  'salesOrder',
  'catalogItem',
  'inventoryStock',
];

/** One line each. Every line must be reported in application code. */
const FORBIDDEN = [
  'tx.$queryRaw`SELECT 1`',
  'tx.$queryRaw(sql)',
  "tx['$queryRaw'](sql)",
  'prisma.$queryRawUnsafe(sql)',
  "prisma['$queryRawUnsafe'](sql)",
  'this.prisma.$executeRaw`SELECT 1`',
  "tx['$executeRaw'](sql)",
  'tx[`$executeRaw`](sql)',
  'prisma.$executeRawUnsafe(sql)',
  "prisma['$executeRawUnsafe'](sql)",
  ...TENANT_MODELS.flatMap((model) => [
    `systemPrisma.${model}.findMany()`,
    `this.systemPrisma.${model}.findMany()`,
  ]),
  'this.prisma.client.$transaction(run)',
];
const ALLOWED = [
  'prisma.customer.findMany()',
  'this.prisma.$transaction(run)',
  'systemPrisma.tenant.findMany()',
];

describe('backend ESLint restrictions', () => {
  // Loading the config is the slow part, so all cases share one instance.
  const eslint = new ESLint({ cwd: CORE_API_ROOT });
  const linter = new Linter();

  async function resolveRule(file: string): Promise<Linter.RuleEntry> {
    const config = (await eslint.calculateConfigForFile(file)) as Linter.Config;
    return config.rules?.[RULE] ?? 0;
  }

  /** Severity and line of what the rule reports. It runs alone, so nothing else can add a message. */
  async function reportedLines(file: string, lines: string[]) {
    const rules = { [RULE]: await resolveRule(file) };
    const messages = linter.verify(lines.join(';\n'), { rules });
    return messages.map(({ ruleId, severity, line }) => [
      ruleId,
      severity,
      line,
    ]);
  }

  beforeAll(() => resolveRule('src/customer/customer.service.ts'), 30_000);

  it.each([
    'src/customer/customer.service.ts',
    'src/prisma/prisma.service.ts',
    'src/not-yet-written/new.service.ts',
  ])(
    'bans raw SQL, tenant models on SystemPrisma and .client.$transaction (AUT-65, AUT-135, AUT-817) in %s',
    async (file) => {
      expect(await reportedLines(file, [...FORBIDDEN, ...ALLOWED])).toEqual(
        FORBIDDEN.map((_, index) => [RULE, ERROR, index + 1]),
      );
    },
  );

  it.each([
    'src/customer/customer.service.spec.ts',
    'src/import/data-import.spec.support.ts',
    'test/tenant-test-utils.ts',
    'prisma/seed.ts',
    'scripts/seed-tenant-member.ts',
    'prisma.config.ts',
  ])('allows them outside of application code: %s', async (file) => {
    expect(await reportedLines(file, FORBIDDEN)).toEqual([]);
  });

  const locksFile = 'src/prisma/locks/advisory-lock.ts';
  const attendanceFile = 'src/hr/hr-attendance-lock.ts';

  it.each(['src/permissions/authorization-lock.ts', locksFile, attendanceFile])(
    'allows only the approved advisory lock statements in %s',
    async (file) => {
      const cases = [
        [locksFile, 'lockTextKey', '$executeRaw'],
        [locksFile, 'lockSharedTextKey', '$executeRaw'],
        [locksFile, 'lockIntPair', '$executeRaw'],
        [locksFile, 'lockNamespacedTextKey', '$executeRaw'],
        [locksFile, 'tryLockTextKey', '$queryRaw'],
        [attendanceFile, 'lockAttendanceOfEvent', '$executeRaw'],
        ['', 'unrelated', ''],
      ];
      for (const [approvedFile, name, method] of cases) {
        const forbidden = [
          ...FORBIDDEN.filter((line) => line !== 'tx.$queryRaw`SELECT 1`'),
          'tx.$executeRawUnsafe(sql)',
          'tx.$queryRawUnsafe(sql)',
          'tx.$executeRaw(sql)',
          'other.$executeRaw`SELECT 1`',
          'other.$queryRaw`SELECT 1`',
        ];
        const allowed = [...ALLOWED];
        for (const tag of ['$executeRaw', '$queryRaw']) {
          const target =
            file === approvedFile && tag === method ? allowed : forbidden;
          target.push(`tx.${tag}\`SELECT 1\``);
        }
        const reported = await reportedLines(file, [
          `function ${name}(tx) {\n${[...forbidden, ...allowed].join(';\n')}\n}`,
        ]);
        expect([name, reported]).toEqual([
          name,
          forbidden.map((_, index) => [RULE, ERROR, index + 2]),
        ]);
      }
    },
  );
});

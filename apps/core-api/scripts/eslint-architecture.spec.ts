import * as path from 'node:path';
import { ESLint, Linter } from 'eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const RULE = 'no-restricted-syntax';

/** One line each. Every line must be reported in application code. */
const FORBIDDEN = [
  'tx.$queryRaw`SELECT 1`',
  'tx.$queryRaw(sql)',
  'prisma.$queryRawUnsafe(sql)',
  'this.prisma.$executeRaw`SELECT 1`',
  'prisma.$executeRawUnsafe(sql)',
  'systemPrisma.customer.findMany()',
  'this.systemPrisma.invoice.findMany()',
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

  /** The lines of the code that the rule reports. It runs alone, so nothing else can add a message. */
  async function reportedLines(file: string, lines: string[]) {
    const rules = { [RULE]: await resolveRule(file) };
    const messages = linter.verify(lines.join(';\n'), { rules });
    return messages.map((message) => [message.ruleId, message.line]);
  }

  beforeAll(() => resolveRule('src/customer/customer.service.ts'), 60_000);

  it.each([
    'src/customer/customer.service.ts',
    'src/prisma/prisma.service.ts',
    'src/not-yet-written/new.service.ts',
  ])(
    'bans raw SQL, tenant models on SystemPrisma and .client.$transaction (AUT-65, AUT-135, AUT-817) in %s',
    async (file) => {
      expect(await reportedLines(file, [...FORBIDDEN, ...ALLOWED])).toEqual(
        FORBIDDEN.map((_, index) => [RULE, index + 1]),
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
});

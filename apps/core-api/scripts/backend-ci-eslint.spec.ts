import * as fs from 'node:fs';
import * as path from 'node:path';
import { ESLint, Linter } from 'eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(CORE_API_ROOT, '../..');

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

function extractGithubJob(workflow: string, jobId: string): string {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${jobId}:`);
  if (start < 0) {
    throw new Error(`GitHub job '${jobId}' not found`);
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[index])) {
      end = index;
      break;
    }
  }

  return lines.slice(start, end).join('\n');
}

const workflow = readRepoFile('.github/workflows/build.yaml');
const backendJob = extractGithubJob(workflow, 'backend');
const lintJob = extractGithubJob(workflow, 'backend-lint');

describe('npm workspaces (AUT-140)', () => {
  const rootPackage = JSON.parse(readRepoFile('package.json')) as {
    workspaces?: string[];
    scripts?: Record<string, string>;
  };

  it('declares apps/* workspaces at the repo root', () => {
    expect(rootPackage.workspaces).toEqual(['apps/*']);
  });

  it('exposes root lint, test, build, and ci scripts across workspaces', () => {
    expect(rootPackage.scripts?.lint).toContain('--workspaces');
    expect(rootPackage.scripts?.test).toContain('--workspaces');
    expect(rootPackage.scripts?.build).toContain('--workspaces');
    expect(rootPackage.scripts?.ci).toBe(
      'npm run lint && npm test && npm run build',
    );
  });

  it('installs the backend job from the root lockfile', () => {
    expect(backendJob).toContain('cache-dependency-path: package-lock.json');
    expect(backendJob).toMatch(/^ {8}run: npm ci$/m);
  });
});

describe('backend PR CI ESLint (AUT-131)', () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(CORE_API_ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> };
  it('runs npm run lint in the backend lint job', () => {
    expect(lintJob).toMatch(/^ {8}run: npm run lint --workspace=core-api$/m);
  });

  it('still runs tenant unique-constraint lint', () => {
    expect(backendJob).toMatch(
      /^ {8}run: npm run lint:prisma-tenant --workspace=core-api$/m,
    );
  });

  it('does not auto-fix when linting', () => {
    expect(packageJson.scripts.lint).not.toMatch(/--fix/);
  });
});

describe('resolved backend ESLint restrictions (AUT-131)', () => {
  const eslint = new ESLint({ cwd: CORE_API_ROOT });
  const linter = new Linter();
  const standardFile = 'src/permissions/authorization-lock.ts';
  const locksFile = 'src/prisma/locks/advisory-lock.ts';
  const attendanceFile = 'src/hr/hr-attendance-lock.ts';
  const rule = 'no-restricted-syntax';

  async function restrictions(file: string) {
    const config: Linter.Config = await eslint.calculateConfigForFile(file);
    const setting = config.rules?.[rule];
    if (!Array.isArray(setting) || setting[0] !== 2) {
      throw new Error(`Expected ${rule} at error severity in ${file}`);
    }
    return setting;
  }

  // Load the TypeScript ESLint plugins once, outside the individual rule probes.
  let defaultRestrictions: string;
  beforeAll(async () => {
    defaultRestrictions = JSON.stringify(await restrictions(standardFile));
  }, 120_000);

  it('keeps the default restrictions on every other application file', async () => {
    const files = fs.readdirSync(path.join(CORE_API_ROOT, 'src'), {
      encoding: 'utf8',
      recursive: true,
    });
    const unexpected: string[] = [];
    for (const relative of files) {
      if (!relative.endsWith('.ts') || /\.spec(\.support)?\.ts$/.test(relative))
        continue;
      const file = 'src/' + relative.split(path.sep).join('/');
      if (file === locksFile || file === attendanceFile) continue;
      if (JSON.stringify(await restrictions(file)) !== defaultRestrictions)
        unexpected.push(file);
    }
    expect(unexpected).toEqual([]);
  }, 30000);

  it.each([standardFile, locksFile, attendanceFile])(
    'allows only the approved transaction tags in %s',
    async (file) => {
      // Run the resolved rule alone so each diagnostic comes from the syntax under test.
      const rules = { [rule]: await restrictions(file) };
      const cases = [
        [locksFile, 'lockTextKey', '$executeRaw'],
        [locksFile, 'lockSharedTextKey', '$executeRaw'],
        [locksFile, 'lockIntPair', '$executeRaw'],
        [locksFile, 'lockNamespacedTextKey', '$executeRaw'],
        [locksFile, 'tryLockTextKey', '$queryRaw'],
        [attendanceFile, 'lockAttendanceOfEvent', '$executeRaw'],
        ['', 'unrelated', ''],
      ] as const;
      for (const [approvedFile, name, method] of cases) {
        const forbidden = [
          'tx.$executeRawUnsafe(sql)',
          'tx.$queryRawUnsafe(sql)',
          'tx.$executeRaw(sql)',
          'tx.$queryRaw(sql)',
          'other.$executeRaw`SELECT 1`',
          'other.$queryRaw`SELECT 1`',
          'systemPrisma.customer.findMany()',
          'this.systemPrisma.invoice.findMany()',
          'this.client.$transaction()',
        ];
        const allowed: string[] = [];
        for (const tag of ['$executeRaw', '$queryRaw']) {
          const target =
            file === approvedFile && tag === method ? allowed : forbidden;
          target.push('tx.' + tag + '`SELECT 1`');
        }
        const body = [...forbidden, ...allowed].join(';\n');
        const messages = linter.verify(`function ${name}(tx) {\n${body}\n}`, {
          rules,
        });
        expect(messages.map((m) => [name, m.ruleId, m.line])).toEqual(
          forbidden.map((_, i) => [name, rule, i + 2]),
        );
      }
    },
  );
});

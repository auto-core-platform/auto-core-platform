/**
 * Guards that the backend stays free of browsers (ADR-0055). Documents are rendered with Typst.
 *
 * Without arguments it checks the imports and the production dependency closure of core-api.
 * With `--image` it checks the filesystem and environment of the container it runs in.
 * Web browser tests (apps/core-web) are out of scope.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from './is-direct-run.mjs';

const FORBIDDEN_PACKAGE =
  /^(?:@playwright\/|@puppeteer\/|@sparticuz\/chrom|(?:playwright|puppeteer)(?:-|$)|(?:chromium|chrome-launcher|selenium-webdriver|webdriverio)$)/;

/** Executables, libraries and install directories that only a browser brings. */
const FORBIDDEN_FILE =
  /^(?:chrome|chromium|chromium-browser|chrome-headless-shell|headless_shell|firefox|msedge|MiniBrowser|chrome_crashpad_handler|libcef\.so|ms-playwright|\.local-browsers|chrome-(?:headless-shell-)?linux(?:64)?|(?:chromium|firefox|webkit)(?:_headless_shell)?-\d+)$/;

const FORBIDDEN_SYSTEM_PACKAGE =
  /^(?:chromium|chrome|google-chrome|firefox|libnss3|libcups2|libatk|libgbm1|libwebkit)/;

const FORBIDDEN_ENV = /^(?:PLAYWRIGHT|PUPPETEER|CHROME|CHROMIUM)_/;

const IMPORT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\s*\(\s*)['"]([^'"\n]+)['"]/g;

export function isForbiddenPackage(specifier) {
  return FORBIDDEN_PACKAGE.test(specifier);
}

export function findForbiddenImports(source) {
  return [...source.matchAll(IMPORT_SPECIFIER)]
    .map((match) => match[1])
    .filter(isForbiddenPackage);
}

/** Where Node would find `name` when required from the lockfile entry `from`. */
function resolveLockEntry(packages, from, name) {
  for (let base = from; ; base = base.slice(0, base.lastIndexOf('/'))) {
    const key = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[key]) return key;
    if (!base.includes('/')) {
      return packages[`node_modules/${name}`] ? `node_modules/${name}` : null;
    }
  }
}

/** The lockfile entries that `npm ci --omit=dev` installs for the entry at `key`, by name. */
function productionDependencies(packages, key) {
  const entry = packages[key] ?? {};
  const names = Object.keys({
    ...entry.dependencies,
    ...entry.optionalDependencies,
    ...entry.peerDependencies,
  });
  return names.flatMap((name) => {
    const target = resolveLockEntry(packages, key, name);
    // An optional peer that only development needs is not installed.
    const skipped =
      !target ||
      (entry.peerDependenciesMeta?.[name]?.optional && packages[target].dev);
    return skipped ? [] : [{ name, key: target }];
  });
}

/** Browser packages reachable from the production dependencies of a workspace, with their chain. */
export function findForbiddenDependencies(lockfile, workspace) {
  const queue = [{ key: workspace, chain: [] }];
  const seen = new Set([workspace]);
  const found = [];
  for (const { key, chain } of queue) {
    for (const dependency of productionDependencies(lockfile.packages, key)) {
      const next = [...chain, dependency.name];
      if (isForbiddenPackage(dependency.name)) found.push(next.join(' > '));
      if (!seen.has(dependency.key)) {
        seen.add(dependency.key);
        queue.push({ key: dependency.key, chain: next });
      }
    }
  }
  return found;
}

function packageNameOf(directory) {
  const parent = path.basename(path.dirname(directory));
  const name = path.basename(directory);
  if (parent === 'node_modules') return name;
  const isScoped =
    parent.startsWith('@') &&
    path.basename(path.dirname(path.dirname(directory))) === 'node_modules';
  return isScoped ? `${parent}/${name}` : null;
}

/** Browser files and packages below `root`; symlinks are not followed. */
export function findBrowserFiles(root, skip = new Set()) {
  const found = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (skip.has(file)) continue;
      const name = entry.isDirectory() ? packageNameOf(file) : null;
      if (
        FORBIDDEN_FILE.test(entry.name) ||
        (name && isForbiddenPackage(name))
      ) {
        found.push(file);
      } else if (entry.isDirectory()) {
        pending.push(file);
      }
    }
  }
  return found;
}

export function findForbiddenSystemPackages(dpkgStatus) {
  return [...dpkgStatus.matchAll(/^Package: (\S+)$/gm)]
    .map((match) => match[1])
    .filter((name) => FORBIDDEN_SYSTEM_PACKAGE.test(name));
}

export function findForbiddenEnv(env) {
  return Object.keys(env).filter((key) => FORBIDDEN_ENV.test(key));
}

const SOURCE_FILE = /\.(?:ts|mts|cts|js|mjs|cjs)$/;

export function checkSources(apiRoot) {
  const imports = ['src', 'scripts', 'test', 'prisma'].flatMap((folder) =>
    readdirSync(path.join(apiRoot, folder), { recursive: true })
      .filter((file) => SOURCE_FILE.test(file))
      // The guard's own spec names browser imports as negative controls.
      .filter((file) => !file.endsWith('check-no-browser.spec.ts'))
      .flatMap((file) =>
        findForbiddenImports(
          readFileSync(path.join(apiRoot, folder, file), 'utf8'),
        ).map((specifier) => `import of ${specifier} in ${folder}/${file}`),
      ),
  );
  const lockfile = JSON.parse(
    readFileSync(path.join(apiRoot, '../../package-lock.json'), 'utf8'),
  );
  return [
    ...imports,
    ...findForbiddenDependencies(lockfile, 'apps/core-api').map(
      (chain) => `production dependency ${chain}`,
    ),
  ];
}

function checkImage() {
  const dpkg = '/var/lib/dpkg/status';
  return [
    ...findBrowserFiles('/', new Set(['/proc', '/sys', '/dev', '/guard'])).map(
      (file) => `browser file ${file}`,
    ),
    ...(existsSync(dpkg)
      ? findForbiddenSystemPackages(readFileSync(dpkg, 'utf8')).map(
          (name) => `system package ${name}`,
        )
      : []),
    ...findForbiddenEnv(process.env).map((key) => `environment ${key}`),
  ];
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: fileURLToPath(import.meta.url),
    argv1: process.argv[1],
  })
) {
  const image = process.argv.includes('--image');
  const findings = image
    ? checkImage()
    : checkSources(fileURLToPath(new URL('..', import.meta.url)));
  if (findings.length > 0) {
    console.error(`Browser found:\n${findings.join('\n')}`);
    process.exit(1);
  }
  console.log(`check-no-browser: ok (${image ? 'image' : 'sources'})`);
}

type LockEntry = {
  dev?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

export function isForbiddenPackage(specifier: string): boolean;
export function findForbiddenImports(source: string): string[];
export function findForbiddenDependencies(
  lockfile: { packages: Record<string, LockEntry> },
  workspace: string,
): string[];
export function findBrowserFiles(root: string, skip?: Set<string>): string[];
export function findForbiddenSystemPackages(dpkgStatus: string): string[];
export function findForbiddenEnv(
  env: Record<string, string | undefined>,
): string[];
export function checkSources(apiRoot: string): string[];

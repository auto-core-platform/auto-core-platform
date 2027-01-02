import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const MINIMUM_WS_VERSION = '8.23.4';
const PINNED_ENGINE_IO_VERSION = '6.6.13';

interface LockfilePackage {
  version?: string;
}

interface Lockfile {
  packages?: Record<string, LockfilePackage>;
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'),
  ) as T;
}

function lockedVersions(packageName: string): string[] {
  const lockfile = readJson<Lockfile>('package-lock.json');
  const suffix = `/node_modules/${packageName}`;
  return Object.entries(lockfile.packages ?? {})
    .filter(
      ([key]) => key === `node_modules/${packageName}` || key.endsWith(suffix),
    )
    .map(([, entry]) => entry.version ?? '0.0.0');
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map((part) => Number.parseInt(part, 10));
  const rightParts = right.split('.').map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

describe('Socket.IO gateway dependency versions (AUT-1142, AUT-1178)', () => {
  it('resolves engine.io to a single pinned copy', () => {
    expect(new Set(lockedVersions('engine.io'))).toEqual(
      new Set([PINNED_ENGINE_IO_VERSION]),
    );
  });

  it('resolves every ws copy to at least the patched version', () => {
    const versions = lockedVersions('ws');
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(
        compareVersions(version, MINIMUM_WS_VERSION),
      ).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps the root ws override that lifts engine.io below the patched version', () => {
    const rootPackage = readJson<{ overrides?: Record<string, unknown> }>(
      'package.json',
    );

    expect(rootPackage.overrides?.ws).toBe(`^${MINIMUM_WS_VERSION}`);
  });
});

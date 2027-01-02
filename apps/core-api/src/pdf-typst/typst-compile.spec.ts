import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { loadTypstToolchain, type TypstToolchain } from './typst-assets.js';
import { compileWithTypst, TYPST_TIMEOUT_MS } from './typst-compile.js';
import { installTypst } from './typst-pdf.spec.support.js';

const run = promisify(execFile);

/** Gone, or a zombie waiting for its reaper. */
function isDead(pid: number): boolean {
  const status = `/proc/${pid}/status`;
  return !existsSync(status) || /State:\s+Z/.test(readFileSync(status, 'utf8'));
}

/**
 * A killed process closes its pipes shortly before the kernel marks it dead, so the
 * result can arrive first. Waits briefly; a surviving process stays far longer.
 */
async function diesShortly(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 100 && !isDead(pid); attempt += 1) {
    await setTimeout(20);
  }
  return isDead(pid);
}

describe('compileWithTypst', () => {
  let toolchain: TypstToolchain;
  let directory: string;

  beforeAll(async () => {
    installTypst();
    toolchain = await loadTypstToolchain(undefined);
  }, 180_000);

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'typst-compile-spec-'));
    await mkdir(join(directory, 'root'));
    await mkdir(join(directory, 'packages'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function compile(source: string) {
    await writeFile(join(directory, 'root/main.typ'), source);
    return compileWithTypst(toolchain, {
      root: join(directory, 'root'),
      packages: join(directory, 'packages'),
      output: join(directory, 'output.pdf'),
      creationTimestamp: 0,
    });
  }

  it.each([
    ['a parent directory', '#read("../secret.txt")'],
    ['an absolute host path', '#read("/etc/hostname")'],
  ])('cannot read through %s', async (_label, source) => {
    await writeFile(join(directory, 'secret.txt'), 'other job');

    const result = await compile(source);

    expect(result.exitCode).not.toBe(0);
    expect(result.diagnostics).toMatch(
      /access denied|escape|outside|not found/i,
    );
  });

  it('cannot resolve a package', async () => {
    const result = await compile('#import "@preview/cetz:0.4.2"');

    expect(result.exitCode).not.toBe(0);
    expect(result.diagnostics).toMatch(/package/i);
    expect(existsSync(join(directory, 'output.pdf'))).toBe(false);
  });

  it('gives the sandboxed process no network and no new process group', async () => {
    const server = createServer((socket) => socket.end());
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const connect = `exec 3<>/dev/tcp/127.0.0.1/${port}`;
    try {
      await expect(run('/bin/bash', ['-c', connect])).resolves.toBeDefined();
      await expect(
        run(toolchain.sandbox, ['/bin/bash', '-c', connect]),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining('Operation not permitted'),
      });
      await expect(
        run(toolchain.sandbox, ['/usr/bin/setsid', '/bin/true']),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining('Operation not permitted'),
      });
    } finally {
      server.close();
    }
  });

  it('passes fixed arguments and no environment to the compiler', async () => {
    const binary = join(directory, 'fake-typst');
    await writeFile(binary, '#!/bin/sh\necho "$*" >&2\n/usr/bin/env >&2\n');
    await chmod(binary, 0o755);

    const { diagnostics } = await compileWithTypst(
      { ...toolchain, binary },
      {
        root: join(directory, 'root'),
        packages: join(directory, 'packages'),
        output: join(directory, 'output.pdf'),
        creationTimestamp: 0,
      },
    );

    expect(diagnostics).toContain('--ignore-system-fonts');
    expect(diagnostics).toContain('--ignore-embedded-fonts');
    expect(diagnostics).toContain(`--root ${join(directory, 'root')}`);
    expect(diagnostics).not.toMatch(/HOME=|DATABASE_URL=|GOOGLE_/);
  });

  it('kills the whole process tree after 15 seconds', async () => {
    expect(TYPST_TIMEOUT_MS).toBe(15_000);
    const pidFile = join(directory, 'child.pid');
    const binary = join(directory, 'fake-typst');
    await writeFile(
      binary,
      `#!/bin/sh\n/bin/sleep 60 &\necho $! > ${pidFile}\nwait\n`,
    );
    await chmod(binary, 0o755);
    const started = Date.now();

    const result = await compileWithTypst(
      { ...toolchain, binary },
      {
        root: join(directory, 'root'),
        packages: join(directory, 'packages'),
        output: join(directory, 'output.pdf'),
        creationTimestamp: 0,
      },
    );

    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(14_900);
    await expect(
      diesShortly(Number(readFileSync(pidFile, 'utf8'))),
    ).resolves.toBe(true);
  }, 30_000);
});

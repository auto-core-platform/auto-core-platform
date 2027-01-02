import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadTypstToolchain } from './typst-assets.js';
import { installTypst } from './typst-pdf.spec.support.js';

const run = promisify(execFile);
const assets = fileURLToPath(new URL('./assets', import.meta.url));
const appRoot = fileURLToPath(new URL('../..', import.meta.url));

describe('Typst toolchain pinning', () => {
  let directory: string;

  beforeAll(() => installTypst(), 180_000);

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'typst-assets-spec-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('pins version, archive and binary digests for every target platform', () => {
    const pin = JSON.parse(
      readFileSync(join(assets, 'typst-pin.json'), 'utf8'),
    ) as { version: string; platforms: Record<string, object> };

    expect(pin.version).toBe('0.15.1');
    expect(Object.keys(pin.platforms).sort()).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-x64',
    ]);
    for (const target of Object.values(pin.platforms)) {
      expect(target).toMatchObject({
        archiveSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        binarySha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
    }
  });

  it('rejects a manipulated download and installs nothing', async () => {
    const archive = join(directory, 'typst.tar.xz');
    await writeFile(archive, 'manipulated');
    const home = join(directory, 'home');

    await expect(
      run(
        process.execPath,
        ['scripts/install-typst.mjs', '--home', home, '--archive', archive],
        { cwd: appRoot },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining('SHA-256 does not match the pin'),
    });
    expect(existsSync(join(home, 'typst'))).toBe(false);
  });

  /** Runs the installer with a `fetch` that gives these answers in turn: a status, or 0 for a lost connection. The pauses are skipped. */
  const installWithAnswers = (...answers: number[]) => {
    const preload = `import { syncBuiltinESMExports } from 'node:module';
      import timers from 'node:timers/promises';
      timers.setTimeout = async () => undefined;
      syncBuiltinESMExports();
      const answers = ${JSON.stringify(answers)};
      globalThis.fetch = async () => {
        const status = answers.shift();
        if (!status) throw new TypeError('fetch failed');
        return new Response('manipulated', { status });
      };`;
    return run(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(preload)}`,
        'scripts/install-typst.mjs',
        '--home',
        join(directory, 'home'),
      ],
      { cwd: appRoot },
    );
  };

  it('downloads again after a lost connection and still checks the digest', async () => {
    await expect(installWithAnswers(0, 200)).rejects.toMatchObject({
      stderr: expect.stringMatching(
        /fetch failed, next try[^]*SHA-256 does not match the pin/,
      ),
    });
  });

  it.each([408, 429, 503])(
    'downloads again after status %i, but not when the file is missing',
    async (status) => {
      await expect(installWithAnswers(status, 404, 200)).rejects.toMatchObject({
        stderr: expect.stringMatching(
          new RegExp(
            `status ${status}, next try[^]*Typst download failed with status 404`,
          ),
        ),
      });
    },
  );

  it('gives up after the fourth try, with growing pauses in between', async () => {
    await expect(
      installWithAnswers(0, 503, 503, 502, 200),
    ).rejects.toMatchObject({
      stderr: expect.stringMatching(
        /in 1000 ms[^]*in 4000 ms[^]*in 10000 ms[^]*Typst download failed with status 502/,
      ),
    });
  });

  it.each(['fonts/NotoSans-Regular.ttf', 'icc/srgb-v4.icc'])(
    'refuses to start with a changed %s',
    async (file) => {
      await cp(assets, directory, { recursive: true });
      await appendFile(join(directory, file), 'x');

      await expect(loadTypstToolchain(undefined, directory)).rejects.toThrow(
        'checksum mismatch',
      );
    },
  );

  it('ships a licence notice beside the bundled font and ICC profile', () => {
    const manifest = JSON.parse(
      readFileSync(join(assets, 'asset-manifest.json'), 'utf8'),
    ) as { files: Record<string, string> };

    for (const [file, digest] of Object.entries(manifest.files)) {
      expect(
        createHash('sha256')
          .update(readFileSync(join(assets, file)))
          .digest('hex'),
      ).toBe(digest);
    }
    expect(readFileSync(join(assets, 'fonts/LICENSE.txt'), 'utf8')).toContain(
      'SIL Open Font License',
    );
    expect(readFileSync(join(assets, 'icc/LICENSE.txt'), 'utf8')).toContain(
      'CC0 1.0 Universal',
    );
  });

  it('refuses a binary that differs from the pin', async () => {
    await writeFile(join(directory, 'typst'), 'other');
    await writeFile(join(directory, 'typst-sandbox'), 'other');

    await expect(loadTypstToolchain(directory)).rejects.toThrow(
      'checksum mismatch',
    );
  });
});

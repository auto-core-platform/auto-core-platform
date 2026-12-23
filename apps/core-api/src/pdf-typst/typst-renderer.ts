import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTypstToolchain, type TypstToolchain } from './typst-assets.js';
import { compileWithTypst, TYPST_TIMEOUT_MS } from './typst-compile.js';
import { TypstRenderError } from './typst-render.error.js';
import {
  validateTypstSnapshot,
  type TypstSnapshot,
  type TypstSnapshotInput,
} from './typst-snapshot.js';

export type TypstRenderInput = TypstSnapshotInput;

export type TypstRendererOptions = {
  /** Directory holding `typst` and `typst-sandbox`; defaults to the local install. */
  home?: string;
  timeoutMs?: number;
  workDirectory?: string;
};

/** Writes one job's inputs: the approved template modules, the snapshot and the logo. */
async function stageJob(
  directory: string,
  toolchain: TypstToolchain,
  snapshot: TypstSnapshot,
  input: TypstRenderInput,
  format: 'pdf' | 'png',
) {
  const root = join(directory, 'root');
  const packages = join(directory, 'packages');
  await mkdir(root, { mode: 0o700 });
  await mkdir(packages, { mode: 0o700 });
  const templates = join(
    toolchain.templateDirectory,
    snapshot.branding.preset_id,
  );
  const files: [string, Buffer | string][] = [
    ['snapshot.json', JSON.stringify(snapshot)],
  ];
  for (const name of await readdir(templates)) {
    files.push([name, await readFile(join(templates, name))]);
  }
  if (input.logoPng) files.push(['logo.png', input.logoPng]);
  files.push(...Object.entries(input.images ?? {}));
  for (const [name, content] of files) {
    await writeFile(join(root, name), content, { mode: 0o400, flag: 'wx' });
  }
  return {
    root,
    packages,
    output: join(directory, format === 'pdf' ? 'output.pdf' : 'page-{0p}.png'),
    format,
    creationTimestamp: Date.parse(`${snapshot.issued_on}T00:00:00Z`) / 1000,
  };
}

/** Renders validated snapshots, one throw-away directory per job. */
export class TypstRenderer {
  private toolchain: Promise<TypstToolchain> | undefined;

  constructor(private readonly options: TypstRendererOptions = {}) {}

  async render(input: TypstRenderInput): Promise<Buffer> {
    return this.compile(input, 'pdf', (_directory, output) => readFile(output));
  }

  /** The pages of the same document as PNG images, for on-screen previews. */
  async renderPages(input: TypstRenderInput): Promise<Buffer[]> {
    return this.compile(input, 'png', async (directory) => {
      const pages = (await readdir(directory))
        .filter((name) => /^page-\d+\.png$/.test(name))
        .sort();
      return Promise.all(pages.map((name) => readFile(join(directory, name))));
    });
  }

  private async compile<T>(
    input: TypstRenderInput,
    format: 'pdf' | 'png',
    collect: (directory: string, output: string) => Promise<T>,
  ): Promise<T> {
    this.toolchain ??= loadTypstToolchain(
      this.options.home ?? process.env.TYPST_HOME,
    );
    const toolchain = await this.toolchain.catch((error: unknown) => {
      this.toolchain = undefined;
      throw error;
    });
    const snapshot = validateTypstSnapshot(input, toolchain.glyphRanges);
    const directory = await mkdtemp(
      join(this.options.workDirectory ?? tmpdir(), 'acp-typst-'),
    );
    try {
      const job = await stageJob(directory, toolchain, snapshot, input, format);
      const result = await compileWithTypst(
        toolchain,
        job,
        this.options.timeoutMs ?? TYPST_TIMEOUT_MS,
      );
      if (result.timedOut) {
        throw new TypstRenderError('TIMEOUT', 'compiler exceeded its deadline');
      }
      if (result.exitCode !== 0) {
        throw new TypstRenderError('COMPILE_FAILED', 'compiler rejected input');
      }
      return await collect(directory, job.output);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

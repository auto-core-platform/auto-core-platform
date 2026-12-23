import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TypstRenderError } from './typst-render.error.js';

const ASSET_DIRECTORY = fileURLToPath(new URL('./assets', import.meta.url));

type AssetManifest = {
  files: Record<string, string>;
  glyph_ranges: [number, number][];
};

type TypstPin = {
  version: string;
  platforms: Record<string, { binarySha256: string } | undefined>;
};

export type TypstToolchain = {
  version: string;
  binary: string;
  sandbox: string;
  fontDirectory: string;
  templateDirectory: string;
  glyphRanges: [number, number][];
};

const sha256 = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function requireDigest(path: string, expected: string): Promise<void> {
  if (sha256(await readFile(path)) !== expected) {
    throw new TypstRenderError('UNAVAILABLE', 'asset checksum mismatch');
  }
}

/** Fails closed unless the binary and every asset in the manifest match their pinned digests. */
export async function loadTypstToolchain(
  home: string | undefined,
  assetDirectory = ASSET_DIRECTORY,
): Promise<TypstToolchain> {
  const platform = `${process.platform}-${process.arch}`;
  if (process.platform !== 'linux') {
    throw new TypstRenderError('UNAVAILABLE', 'sandbox requires Linux');
  }
  const pin = await readJson<TypstPin>(join(assetDirectory, 'typst-pin.json'));
  const target = pin.platforms[platform];
  if (!target) {
    throw new TypstRenderError('UNAVAILABLE', `no pinned build: ${platform}`);
  }
  const directory =
    home ??
    fileURLToPath(
      new URL(`../../.typst/${pin.version}-${platform}`, import.meta.url),
    );
  const manifest = await readJson<AssetManifest>(
    join(assetDirectory, 'asset-manifest.json'),
  );
  try {
    await requireDigest(join(directory, 'typst'), target.binarySha256);
    for (const [file, digest] of Object.entries(manifest.files)) {
      await requireDigest(join(assetDirectory, file), digest);
    }
    await readFile(join(directory, 'typst-sandbox'));
  } catch (error) {
    if (error instanceof TypstRenderError) throw error;
    throw new TypstRenderError('UNAVAILABLE', 'toolchain is not installed');
  }
  return {
    version: pin.version,
    binary: join(directory, 'typst'),
    sandbox: join(directory, 'typst-sandbox'),
    fontDirectory: join(assetDirectory, 'fonts'),
    templateDirectory: join(assetDirectory, 'templates'),
    glyphRanges: manifest.glyph_ranges,
  };
}

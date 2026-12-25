import { globSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packWeightedShards, parseShardSpec } from '../../../tools/ci-shard-lib.mjs';
import { isDirectRun } from './is-direct-run.mjs';

const apiDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const lintGlob = '{src,apps,libs,test}/**/*.ts';
// Measured with `eslint --stats`: test files cost about half as much per byte, because eslint.config.mjs turns rules off for them.
const testFileWeight = 0.55;

export function listLintFiles(cwd = apiDirectory) {
  return globSync(lintGlob, { cwd })
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
}

function isTestFile(file) {
  return file.startsWith('test/') || /\.spec(\.support)?\.ts$/.test(file);
}

function lintWeight(file, cwd) {
  return statSync(path.join(cwd, file)).size * (isTestFile(file) ? testFileWeight : 1);
}

/** The files of one part; `shardValue` is `<index>/<count>`, for example `1/2`. */
export function selectLintShard(shardValue, cwd = apiDirectory) {
  const { index, count } = parseShardSpec(`--shard=${shardValue}`);
  const files = listLintFiles(cwd);
  const weights = Object.fromEntries(files.map((file) => [file, lintWeight(file, cwd)]));
  const shardFiles = packWeightedShards(files, count, (file) => file, weights)[index - 1];
  if (shardFiles.length === 0) {
    throw new Error(`No files to lint in part ${index}/${count} (${files.length} files in total).`);
  }
  return shardFiles;
}

export function buildEslintArgs(shardValue, cwd = apiDirectory) {
  if (shardValue === undefined) {
    return [lintGlob];
  }
  const files = selectLintShard(shardValue, cwd);
  console.log(`Backend lint: ${files.length} files in part ${shardValue}.`);
  // Same as the glob: a file that the config ignores is left out without a warning.
  return ['--no-warn-ignored', ...files];
}

async function runLint() {
  process.chdir(apiDirectory);
  const eslintPackage = createRequire(import.meta.url).resolve('eslint/package.json');
  const eslintBin = path.join(path.dirname(eslintPackage), 'bin/eslint.js');
  // Runs the ESLint CLI in this process: thousands of paths could exceed the argument length limit of a new one.
  process.argv = [process.execPath, eslintBin, ...buildEslintArgs(process.env.LINT_SHARD)];
  await import(pathToFileURL(eslintBin).href);
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  await runLint();
}

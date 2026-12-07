import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

/**
 * @typedef {object} ManifestEntry
 * @property {string} [file]
 * @property {boolean} [isEntry]
 * @property {string[]} [imports]
 * @property {string[]} [css]
 */

/**
 * @typedef {object} StartupBundleMetrics
 * @property {number} startupFiles
 * @property {number} startupAssetFiles
 * @property {number} startupRawBytes
 * @property {number} startupGzipBytes
 * @property {string} entryFile
 * @property {number} entryRawBytes
 * @property {number} entryGzipBytes
 */

/**
 * Walk the entry chunk's static imports and CSS assets from a Vite manifest and
 * measure the startup bundle (raw + gzip bytes).
 * @param {string} distDir
 * @returns {StartupBundleMetrics}
 */
export function measureStartupBundle(distDir) {
  const manifestPath = path.join(distDir, '.vite', 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const entryKey = Object.keys(manifest).find((key) => manifest[key]?.isEntry)
  if (!entryKey) {
    throw new Error(`No entry chunk found in ${manifestPath}`)
  }

  const visited = new Set()
  const files = new Set()

  function walk(key) {
    if (visited.has(key)) return
    visited.add(key)
    const item = manifest[key]
    if (!item) return
    if (item.file) files.add(item.file)
    for (const css of item.css ?? []) files.add(css)
    for (const imp of item.imports ?? []) walk(imp)
  }

  walk(entryKey)

  let startupRawBytes = 0
  let startupGzipBytes = 0
  for (const relPath of files) {
    const buf = fs.readFileSync(path.join(distDir, relPath))
    startupRawBytes += buf.length
    startupGzipBytes += zlib.gzipSync(buf).length
  }

  const entryFile = manifest[entryKey].file ?? ''
  const entryBuf = fs.readFileSync(path.join(distDir, entryFile))

  return {
    startupFiles: files.size + 1, // + index.html
    startupAssetFiles: files.size,
    startupRawBytes,
    startupGzipBytes,
    entryFile,
    entryRawBytes: entryBuf.length,
    entryGzipBytes: zlib.gzipSync(entryBuf).length,
  }
}

function parseArgs(argv) {
  const args = { dist: undefined, out: undefined }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist') args.dist = argv[(i += 1)]
    else if (argv[i] === '--out') args.out = argv[(i += 1)]
  }
  return args
}

function main() {
  const { dist, out } = parseArgs(process.argv.slice(2))
  if (!dist || !out) {
    console.error('Usage: node measure-startup-bundle.mjs --dist <dir> --out <json>')
    process.exit(2)
  }
  const metrics = measureStartupBundle(dist)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify(metrics, null, 2)}\n`)
  console.log(
    `startup bundle: files=${metrics.startupFiles} gzip=${metrics.startupGzipBytes} entryGzip=${metrics.entryGzipBytes} -> ${out}`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}

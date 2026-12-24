/**
 * Index and frontmatter check of the feature specs (docs/internal/02-Feature-Specs). The statuses are explained in
 * docs/internal/README.md, "Spec status".
 *
 * The index is printed, never committed: every PR with a spec would change the same generated file.
 */
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'

export const STATUSES = ['draft', 'proposed', 'accepted', 'implemented', 'superseded', 'reference']

const USAGE = 'Usage: node tools/spec-index.mjs [--check]'

/** Parsed frontmatter; undefined when it is missing, not closed or not valid YAML. */
function readFrontmatter(markdown) {
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/.exec(markdown)
  if (!block) return undefined
  try {
    const data = yaml.load(block[1] ?? '') ?? {}
    return typeof data === 'object' ? data : undefined
  } catch {
    return undefined
  }
}

export function parseSpec(file, markdown) {
  const data = readFrontmatter(markdown)
  const read = (name) => (typeof data?.[name] === 'string' ? data[name].trim() : '')
  return {
    file,
    hasFrontmatter: data !== undefined,
    title: read('title'),
    module: read('module'),
    status: read('status'),
    note: read('status-note'),
  }
}

/** All Markdown files below `root`, sorted, with `/` in the paths on every system. */
export function readSpecs(root) {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.mdx?$/i.test(entry.name))
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort()
    .map((file) => parseSpec(file, fs.readFileSync(path.join(root, file), 'utf8')))
}

export function specErrors({ hasFrontmatter, title, status, note }) {
  if (!hasFrontmatter) return ['no valid YAML frontmatter; it needs at least title and status']
  const errors = []
  const allowed = `use one of: ${STATUSES.join(', ')} (docs/internal/README.md, "Spec status")`
  if (!title || title.includes('{{')) errors.push('title is missing or not text (put it in quotes)')
  if (!status) errors.push(`status is missing or not text; ${allowed}`)
  else if (!STATUSES.includes(status)) errors.push(`unknown status "${status}"; ${allowed}. Details go into status-note`)
  else if (status === 'superseded' && !note) errors.push('superseded needs a status-note in quotes that names the successor')
  return errors
}

export function formatIndex(specs, rootLabel) {
  const lines = ['status | title | module | file']
  const byFolder = Map.groupBy(specs, ({ file }) => path.posix.dirname(file))
  for (const [folder, group] of byFolder) {
    lines.push('', `## ${path.posix.join(rootLabel, folder)}/`)
    for (const { file, title, module, status, note } of group) {
      const statusText = (status || '?') + (note ? ` (${note})` : '')
      lines.push([statusText, title || '?', module || '?', path.posix.basename(file)].join(' | '))
    }
  }
  return lines
}

/** Runs the command line and returns what to print and the exit code. */
export function runSpecIndex(args, root, rootLabel) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) return { exitCode: 2, output: [USAGE] }
  const specs = readSpecs(root)
  if (args.length === 0) return { exitCode: 0, output: formatIndex(specs, rootLabel) }
  if (specs.length === 0) return { exitCode: 1, output: [`::error::No feature specs found in ${rootLabel}`] }
  const errors = specs.flatMap((spec) =>
    specErrors(spec).map((error) => {
      const file = path.posix.join(rootLabel, spec.file)
      return `::error file=${file}::${file}: ${error}`
    }),
  )
  if (errors.length > 0) return { exitCode: 1, output: errors }
  return { exitCode: 0, output: [`${specs.length} feature specs have a title and a valid status.`] }
}

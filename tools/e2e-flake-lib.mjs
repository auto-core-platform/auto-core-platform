/**
 * Baseline and report for the flakiness lint of the Playwright specs (apps/core-web/eslint-e2e-flake.config.js).
 *
 * A finding is identified by file, rule and source text, never by its line, so moving code does not make it new.
 * Findings that existed when the lint was added are frozen in the baseline; only surplus ones are reported.
 */

export const BASELINE_FILE = 'tools/e2e-flake-baseline.json'
export const WEB_ROOT = 'apps/core-web'
const SNIPPET_LENGTH = 120

/** The reported source text on one line, without whitespace differences. */
export function snippetOf(source, message) {
  const lines = source.split('\n').slice(message.line - 1, message.endLine ?? message.line)
  lines[lines.length - 1] = lines.at(-1).slice(0, message.endColumn === undefined ? undefined : message.endColumn - 1)
  lines[0] = lines[0].slice(message.column - 1)
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LENGTH)
}

/** Flattens ESLint results. A file that cannot be parsed is an error of the run, not a finding. */
export function toFindings(results, relativePath) {
  return results.flatMap((result) => {
    const file = relativePath(result.filePath)
    const fatal = result.messages.find((message) => message.fatal)
    if (fatal) throw new Error(`${file}:${fatal.line}: ${fatal.message}`)
    // Messages without a rule are ESLint's notes about ignored disable comments.
    return result.messages
      .filter((message) => message.ruleId)
      .map((message) => ({
        file,
        line: message.line,
        rule: message.ruleId,
        message: message.message,
        snippet: snippetOf(result.source, message),
      }))
  })
}

const byKey = ([a], [b]) => (a < b ? -1 : 1)
const sortedObject = (map, value = (entry) => entry) =>
  Object.fromEntries([...map].sort(byKey).map(([key, entry]) => [key, value(entry)]))

/** Baseline JSON: rule -> file -> source text -> count. */
export function toBaselineJson(findings) {
  const rules = new Map()
  for (const { rule, file, snippet } of findings) {
    const files = rules.get(rule) ?? new Map()
    const snippets = files.get(file) ?? new Map()
    rules.set(rule, files.set(file, snippets.set(snippet, (snippets.get(snippet) ?? 0) + 1)))
  }
  return `${JSON.stringify(sortedObject(rules, (files) => sortedObject(files, (snippets) => sortedObject(snippets))), null, 1)}\n`
}

/** Findings beyond the highest baseline count of their source text. With equal text, the later lines count as new. */
export function newFindings(findings, ...baselines) {
  const used = new Map()
  return findings.filter(({ rule, file, snippet }) => {
    const key = JSON.stringify([rule, file, snippet])
    used.set(key, (used.get(key) ?? 0) + 1)
    return used.get(key) > Math.max(...baselines.map((baseline) => baseline[rule]?.[file]?.[snippet] ?? 0))
  })
}

const escapeData = (text) => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
const escapeProperty = (text) => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C')

/** One GitHub annotation per finding, shown at its line in the PR. */
export function toAnnotation({ file, line, rule, message }, level) {
  return `::${level} file=${escapeProperty(file)},line=${line},title=${escapeProperty(`Flaky test pattern (${rule})`)}::${escapeData(message)}`
}

/** Markdown for the job summary, grouped by rule so that each explanation appears once. */
export function toSummary(findings, blocking) {
  const groups = Map.groupBy(findings, (finding) => finding.rule)
  const sections = [...groups].map(([rule, group]) =>
    [`**${rule}**: ${group[0].message}`, '', ...group.map(({ file, line, snippet }) => `- \`${file}:${line}\` \`${snippet.replaceAll('`', "'")}\``)].join('\n'),
  )
  return [
    `### ${findings.length} new flaky test pattern(s) in UI specs ${blocking ? '' : '(advisory)'}`.trim(),
    ...sections,
    `Fix them, or keep a deliberate exception with \`npm run e2e-flake:baseline\` and a reason in the PR. See \`${WEB_ROOT}/e2e/README.md\`.`,
  ].join('\n\n')
}

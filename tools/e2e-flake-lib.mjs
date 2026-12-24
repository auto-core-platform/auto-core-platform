/**
 * Comparison and report for the flakiness lint of the Playwright specs (apps/core-web/eslint-e2e-flake.config.js).
 *
 * A pull request answers for the findings that it adds compared with its merge base. A finding is identified by file, rule
 * and source text, never by its line. There is no list of accepted findings, so the number can only go down.
 */

export const WEB_ROOT = 'apps/core-web'
const SNIPPET_LENGTH = 120

/** The extensions of Playwright's default `testMatch`. */
export const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const SPEC_FILE = /\.(?:spec|test)\.[cm]?[jt]sx?$/

/**
 * Rules with one finding per file, for example "this spec imports the wrong thing". All these findings have the same text, so
 * a deleted old spec would pay for a new one. For these rules only a file that git sees as renamed keeps its finding.
 */
export const PER_FILE_RULES = new Set(['e2e-flake/strict-test-import'])

const BROWSER_TEST_RULE =
  'Playwright is for flows across pages and for what only a real browser can show; everything else is a vitest component test (agents.md, "Browser test or component test").'

function reportedSource(source, message) {
  const lines = source.split('\n').slice(message.line - 1, message.endLine ?? message.line)
  lines[lines.length - 1] = lines.at(-1).slice(0, message.endColumn === undefined ? undefined : message.endColumn - 1)
  lines[0] = lines[0].slice(message.column - 1)
  return lines.join('\n')
}

/** The reported source text on one line, for the report. */
export const snippetOf = (source, message) => reportedSource(source, message).replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LENGTH)

/** The same without any whitespace, for the comparison: a line wrapped differently is not a new finding. */
const textOf = (source, message) => reportedSource(source, message).replace(/\s+/g, '').slice(0, SNIPPET_LENGTH)

/** The first parsing error of an ESLint result. */
export const parsingError = ({ messages }) => messages.find((message) => message.fatal)

/** Flattens ESLint results. A file that cannot be parsed is an error of the run, not a finding. */
export function toFindings(results, relativePath) {
  return results.flatMap((result) => {
    const file = relativePath(result.filePath)
    const fatal = parsingError(result)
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
        text: textOf(result.source, message),
      }))
  })
}

/** Changed files from `git diff --name-status -z`: `before` is missing for a new file, `after` for a deleted one. */
export function parseNameStatus(output) {
  const tokens = output.split('\0').filter(Boolean)
  const changes = []
  while (tokens.length > 0) {
    const status = tokens.shift()
    const before = tokens.shift()
    if (status.startsWith('R')) changes.push({ before, after: tokens.shift() })
    else changes.push({ before: status === 'A' ? undefined : before, after: status === 'D' ? undefined : before })
  }
  return changes
}

const inFile = ({ rule, file, text }) => JSON.stringify([rule, file, text])
const anywhere = ({ rule, text }) => JSON.stringify([rule, text])

/** The findings that have no partner in `others`. With equal keys, the later ones are left over. */
function without(findings, others, keyOf) {
  const partners = new Map()
  for (const key of others.map(keyOf)) partners.set(key, (partners.get(key) ?? 0) + 1)
  return findings.filter((finding) => {
    const key = keyOf(finding)
    const count = partners.get(key) ?? 0
    partners.set(key, count - 1)
    return count <= 0
  })
}

/**
 * The findings that the change adds. First each file is compared with itself, under its old name if it was renamed. What is
 * left may still have moved here from another changed file, which must have lost the same source text.
 */
export function newFindings(findings, atBase, changes, perFileRules = PER_FILE_RULES) {
  const newNames = new Map(changes.filter(({ before, after }) => before && after).map(({ before, after }) => [before, after]))
  const before = atBase.map((finding) => ({ ...finding, file: newNames.get(finding.file) ?? finding.file }))
  const gone = without(before, findings, inFile).filter(({ rule }) => !perFileRules.has(rule))
  return without(without(findings, before, inFile), gone, anywhere)
}

/** Number of tests written in a file. A test inside a loop counts once. */
export const countTests = (source) => source.match(/^[ \t]*test\(/gm)?.length ?? 0

/** New spec files and additional tests. Takes the changed files with their sources; a renamed file is not new. */
export function browserTestGrowth(changes) {
  const specs = changes.filter(({ before, after }) => SPEC_FILE.test(after ?? before))
  return {
    files: specs.filter(({ before }) => !before).length,
    tests: specs.reduce((sum, { sourceBefore = '', source = '' }) => sum + countTests(source) - countTests(sourceBefore), 0),
  }
}

/** One sentence for the notice, or undefined when the change adds no browser tests. */
export function toGrowthNotice({ files, tests }) {
  if (files <= 0 && tests <= 0) return undefined
  return `This PR adds ${files} new Playwright spec file(s) and ${Math.max(tests, 0)} browser test(s), loops counted once. ${BROWSER_TEST_RULE}`
}

/** Findings per rule, as information about what is still left. */
export function toTotals(findings) {
  const lines = [...Map.groupBy(findings, (finding) => finding.rule)]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([rule, group]) => `- ${rule}: ${group.length} in ${new Set(group.map(({ file }) => file)).size} file(s)`)
  return [`${findings.length} known flaky test pattern(s) in UI specs`, ...lines].join('\n')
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
    `Fix them: the check has no list of exceptions. See \`${WEB_ROOT}/e2e/README.md\`.`,
  ].join('\n\n')
}

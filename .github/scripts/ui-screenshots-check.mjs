import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeRepoPath } from './codeowners-match-lib.mjs'
import { listChangedPathsAgainstBase, readRiskCheckCliEnv } from './risk-from-paths.mjs'

const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(\s*[^\s)]+[^)]*\)/
const HTML_IMAGE_RE = /<img\b/i
const GITHUB_ATTACHMENT_URL_RE =
  /https:\/\/(?:github\.com\/(?:user-attachments|[^/\s]+\/[^/\s]+\/assets)\/|user-images\.githubusercontent\.com\/)\S+/i
const NA_LINE_RE = /^Screenshots:\s*n\/a\s*[-–]\s*(.+)$/i
// Screenshot evidence as named Playwright attachments (testInfo.attach) of this head's CI run. The ACP
// orchestrator downloads them from the playwright-report-* artifacts and the code reviewer opens them.
const PLAYWRIGHT_ATTACHMENTS_LINE_RE = /^Screenshots:\s*Playwright attachments?\s*[-–:]\s*(.+)$/i
const WHEN_THEN_RE = /\bWHEN\b[\s\S]*\bTHEN\b/

/**
 * Returns true when a repo-relative path is a non-test UI TSX file under `apps/core-web/src/`.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isUiComponentPath(filePath) {
  const normalized = normalizeRepoPath(filePath)
  if (!normalized.startsWith('apps/core-web/src/') || !normalized.endsWith('.tsx')) {
    return false
  }
  if (normalized.endsWith('.test.tsx') || normalized.endsWith('.spec.tsx')) {
    return false
  }
  if (normalized.startsWith('apps/core-web/src/test/') || normalized.includes('/__tests__/')) {
    return false
  }
  return true
}

/**
 * Returns true when a repo-relative path is a Playwright e2e spec under `apps/core-web/e2e/`.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isE2eSpecPath(filePath) {
  const normalized = normalizeRepoPath(filePath)
  return normalized.startsWith('apps/core-web/e2e/') && normalized.endsWith('.spec.ts')
}

function stripHtmlComments(body) {
  let stripped = body
  let prev
  do {
    prev = stripped
    stripped = stripped.replace(/<!--[\s\S]*?-->/g, '')
  } while (stripped !== prev)
  return stripped
}

const AGENT_PR_BODY_BEGIN = '<!-- CURSOR_AGENT_PR_BODY_BEGIN -->'
const AGENT_PR_BODY_END = '<!-- CURSOR_AGENT_PR_BODY_END -->'

/**
 * Cloud agents keep an earlier description above the marker and write the current
 * description between the markers. Screenshot lines are read from that section so a
 * stale line above the marker cannot fail the check.
 *
 * @param {string} body
 * @returns {string}
 */
function descriptionForScreenshotCheck(body) {
  const start = body.indexOf(AGENT_PR_BODY_BEGIN)
  if (start === -1) return body
  const after = start + AGENT_PR_BODY_BEGIN.length
  const end = body.indexOf(AGENT_PR_BODY_END, after)
  return end === -1 ? body.slice(after) : body.slice(after, end)
}

/**
 * Returns true when the PR body contains a `Screenshots: n/a – <reason>` line with a non-empty reason.
 *
 * @param {string | null | undefined} body
 * @returns {boolean}
 */
export function hasNaEscape(body) {
  if (!body || typeof body !== 'string') {
    return false
  }
  const stripped = stripHtmlComments(descriptionForScreenshotCheck(body))
  return stripped.split(/\r?\n/).some((rawLine) => {
    const match = NA_LINE_RE.exec(rawLine.trim())
    return Boolean(match && match[1].trim().length > 0)
  })
}

function splitAttachmentTokens(rawNames) {
  return rawNames
    .split(/[,;\s]+/)
    .map((token) => token.replace(/^[`'"]+|[`'"]+$/g, '').trim())
    .filter(Boolean)
}

/**
 * Extracts attachment names from `Screenshots: Playwright attachments – <names>` lines (ignoring HTML comments).
 * Returns `null` when no non-empty Playwright attachments line is present.
 *
 * @param {string | null | undefined} body
 * @returns {string[] | null}
 */
export function extractPlaywrightAttachmentNames(body) {
  if (!body || typeof body !== 'string') {
    return null
  }
  const names = []
  for (const rawLine of stripHtmlComments(descriptionForScreenshotCheck(body)).split(/\r?\n/)) {
    const match = PLAYWRIGHT_ATTACHMENTS_LINE_RE.exec(rawLine.trim())
    const rawNames = match?.[1]?.trim()
    if (rawNames) {
      names.push(...splitAttachmentTokens(rawNames))
    }
  }
  return names.length > 0 ? names : null
}

/**
 * Returns true when the PR body contains an image (markdown, `<img>`, or GitHub attachment URL),
 * a `Screenshots: Playwright attachments – <names>` line, or a `Screenshots: n/a – <reason>` line
 * with a non-empty reason (ignoring HTML comments).
 *
 * @param {string | null | undefined} body
 * @returns {boolean}
 */
export function hasScreenshotOrNa(body) {
  if (!body || typeof body !== 'string') {
    return false
  }
  const stripped = stripHtmlComments(descriptionForScreenshotCheck(body))
  if (
    MARKDOWN_IMAGE_RE.test(stripped) ||
    HTML_IMAGE_RE.test(stripped) ||
    GITHUB_ATTACHMENT_URL_RE.test(stripped)
  ) {
    return true
  }
  return hasNaEscape(stripped) || extractPlaywrightAttachmentNames(stripped) !== null
}

function isIdentStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$'
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

function skipLineComment(source, index) {
  const nl = source.indexOf('\n', index + 2)
  return nl === -1 ? source.length : nl
}

function skipBlockComment(source, index) {
  const end = source.indexOf('*/', index + 2)
  return end === -1 ? source.length : end + 2
}

function skipQuotedString(source, index) {
  const quote = source[index]
  let i = index + 1
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] === quote) {
      return i + 1
    }
    i++
  }
  return source.length
}

function skipTemplateLiteral(source, index) {
  let i = index + 1
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] === '`') {
      return i + 1
    }
    if (source[i] === '$' && source[i + 1] === '{') {
      const endBrace = findMatchingDelimiter(source, i + 1, '{', '}')
      i = endBrace === -1 ? source.length : endBrace + 1
      continue
    }
    i++
  }
  return source.length
}

function skipCodeTriviaOrLiteral(source, index) {
  const ch = source[index]
  if (ch === '/' && source[index + 1] === '/') return skipLineComment(source, index)
  if (ch === '/' && source[index + 1] === '*') return skipBlockComment(source, index)
  if (ch === "'" || ch === '"') return skipQuotedString(source, index)
  if (ch === '`') return skipTemplateLiteral(source, index)
  return -1
}

function findMatchingDelimiter(source, openIndex, openChar, closeChar) {
  let depth = 0
  let i = openIndex
  while (i < source.length) {
    const skipped = skipCodeTriviaOrLiteral(source, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    if (source[i] === openChar) depth++
    else if (source[i] === closeChar && --depth === 0) return i
    i++
  }
  return -1
}

function skipWhitespace(source, index) {
  let i = index
  while (i < source.length && /\s/.test(source[i])) i++
  return i
}

function updateDepth(ch, depth) {
  if (ch === '(') depth.paren++
  else if (ch === ')') depth.paren--
  else if (ch === '[') depth.bracket++
  else if (ch === ']') depth.bracket--
  else if (ch === '{') depth.brace++
  else if (ch === '}') depth.brace--
}

function splitTopLevelArgs(argsText) {
  const args = []
  const depth = { paren: 0, bracket: 0, brace: 0 }
  let start = 0
  let i = 0

  while (i < argsText.length) {
    const skipped = skipCodeTriviaOrLiteral(argsText, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const ch = argsText[i]
    updateDepth(ch, depth)
    if (ch === ',' && depth.paren === 0 && depth.bracket === 0 && depth.brace === 0) {
      const arg = argsText.slice(start, i).trim()
      if (arg) args.push(arg)
      start = i + 1
    }
    i++
  }

  const tail = argsText.slice(start).trim()
  if (tail) args.push(tail)
  return args
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function makeLiteralMatcher(value) {
  return {
    kind: 'literal',
    value,
    matches: (candidate) => candidate === value,
  }
}

function parseTemplateParts(trimmed) {
  const staticParts = []
  let current = ''
  let i = 1
  while (i < trimmed.length - 1) {
    if (trimmed[i] === '\\') {
      current += trimmed[i + 1] ?? ''
      i += 2
    } else if (trimmed[i] === '$' && trimmed[i + 1] === '{') {
      staticParts.push(current)
      current = ''
      const endBrace = findMatchingDelimiter(trimmed, i + 1, '{', '}')
      i = endBrace === -1 ? trimmed.length - 1 : endBrace + 1
    } else {
      current += trimmed[i]
      i++
    }
  }
  staticParts.push(current)
  return staticParts
}

/**
 * Parses a string or template literal expression into an attachment matcher.
 * Returns `{ kind: 'literal', value, matches(name) }` or `{ kind: 'template', pattern, regex, matches(name) }`,
 * or `null` if the expression is not a string/template literal.
 *
 * @param {string} exprText
 */
export function parseAttachmentExpression(exprText) {
  const trimmed = exprText.trim()
  if (!trimmed) return null

  const first = trimmed[0]
  if ((first === "'" || first === '"') && skipQuotedString(trimmed, 0) === trimmed.length) {
    return makeLiteralMatcher(trimmed.slice(1, -1).replace(/\\(.)/g, '$1'))
  }

  if (first === '`' && skipTemplateLiteral(trimmed, 0) === trimmed.length) {
    const staticParts = parseTemplateParts(trimmed)
    if (staticParts.length === 1) {
      return makeLiteralMatcher(staticParts[0])
    }
    const regex = new RegExp(`^${staticParts.map(escapeRegExp).join('.+?')}$`)
    return {
      kind: 'template',
      pattern: trimmed.slice(1, -1),
      regex,
      matches: (candidate) => regex.test(candidate),
    }
  }

  return null
}

function parseParameterNames(paramsText) {
  return splitTopLevelArgs(paramsText).map((rawParam) => {
    const withoutRest = rawParam.replace(/^\.\.\./, '').trim()
    return /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(withoutRest)?.[1] ?? ''
  })
}

function findBodyOpenBrace(source, startIndex) {
  let i = startIndex
  while (i < source.length && source[i] !== '{' && source[i] !== ';') {
    if (source[i] === '(') {
      const innerClose = findMatchingDelimiter(source, i, '(', ')')
      if (innerClose !== -1) {
        i = innerClose + 1
        continue
      }
    }
    i++
  }
  return source[i] === '{' ? i : -1
}

function extractCallbackBody(callbackExpr) {
  const trimmed = callbackExpr.trim()
  const openParen = trimmed.indexOf('(')
  if (openParen === -1) return null
  const closeParen = findMatchingDelimiter(trimmed, openParen, '(', ')')
  if (closeParen === -1) return null
  const openBrace = findBodyOpenBrace(trimmed, closeParen + 1)
  if (openBrace === -1) return null
  const closeBrace = findMatchingDelimiter(trimmed, openBrace, '{', '}')
  if (closeBrace === -1) return null
  return {
    params: splitTopLevelArgs(trimmed.slice(openParen + 1, closeParen)),
    body: trimmed.slice(openBrace + 1, closeBrace),
  }
}

function isAttachReceiver(prefix, testInfoNames) {
  if (prefix.endsWith('test.info()')) return true
  return testInfoNames.some((name) => new RegExp(`\\b${escapeRegExp(name)}$`).test(prefix))
}

function parseAttachCallAt(body, dotIndex, testInfoNames) {
  if (!body.startsWith('.attach', dotIndex) || isIdentPart(body[dotIndex + 7] ?? '')) {
    return null
  }
  const openParen = skipWhitespace(body, dotIndex + 7)
  if (body[openParen] !== '(') return null
  const closeParen = findMatchingDelimiter(body, openParen, '(', ')')
  if (closeParen === -1) return null

  const prefix = body.slice(Math.max(0, dotIndex - 32), dotIndex).trimEnd()
  if (!isAttachReceiver(prefix, testInfoNames)) {
    return { nextIndex: closeParen + 1, attachment: null }
  }
  const args = splitTopLevelArgs(body.slice(openParen + 1, closeParen))
  const attachment = args[0]
    ? parseAttachmentExpression(args[0]) ?? { kind: 'dynamic', raw: args[0].trim() }
    : null
  return { nextIndex: closeParen + 1, attachment, matched: true }
}

function findAttachCallsInBody(body, testInfoNames) {
  const attachments = []
  let hasAttach = false
  let i = 0

  while (i < body.length) {
    const skipped = skipCodeTriviaOrLiteral(body, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const call = body[i] === '.' ? parseAttachCallAt(body, i, testInfoNames) : null
    if (call) {
      if (call.matched) hasAttach = true
      if (call.attachment) attachments.push(call.attachment)
      i = call.nextIndex
      continue
    }
    i++
  }

  return { hasAttach, attachments }
}

function scanFunctionCandidates(source, regex) {
  const candidates = []
  let match
  while ((match = regex.exec(source)) !== null) {
    const openParen = match[0].length + match.index - 1
    const closeParen = findMatchingDelimiter(source, openParen, '(', ')')
    if (closeParen === -1) continue
    const openBrace = findBodyOpenBrace(source, closeParen + 1)
    if (openBrace === -1) continue
    const closeBrace = findMatchingDelimiter(source, openBrace, '{', '}')
    if (closeBrace === -1) continue
    candidates.push({
      name: match[1],
      paramNames: parseParameterNames(source.slice(openParen + 1, closeParen)),
      body: source.slice(openBrace + 1, closeBrace),
    })
  }
  return candidates
}

function buildHelperDescriptor(candidate) {
  const infoParams = candidate.paramNames.filter(
    (p) => p === 'testInfo' || p === 'info' || p.toLowerCase().includes('testinfo'),
  )
  const { hasAttach, attachments } = findAttachCallsInBody(
    candidate.body,
    infoParams.length > 0 ? infoParams : ['testInfo'],
  )
  if (!hasAttach) return null

  const staticAttachments = []
  const nameParamIndices = []
  for (const att of attachments) {
    if (att.kind === 'dynamic') {
      const idx = candidate.paramNames.indexOf(att.raw)
      if (idx !== -1) nameParamIndices.push(idx)
    } else {
      staticAttachments.push(att)
    }
  }
  return { staticAttachments, nameParamIndices }
}

function collectLocalAttachHelpers(source) {
  const helpers = new Map()
  const candidates = [
    ...scanFunctionCandidates(source, /\b(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g),
    ...scanFunctionCandidates(
      source,
      /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?\(/g,
    ),
  ]
  for (const candidate of candidates) {
    const descriptor = buildHelperDescriptor(candidate)
    if (descriptor) helpers.set(candidate.name, descriptor)
  }
  return helpers
}

function extractHelperCallAttachments(helper, argsText) {
  const attachments = [...helper.staticAttachments]
  const callArgs = splitTopLevelArgs(argsText)
  for (const paramIdx of helper.nameParamIndices) {
    const parsed = callArgs[paramIdx] ? parseAttachmentExpression(callArgs[paramIdx]) : null
    if (parsed) attachments.push(parsed)
  }
  return attachments
}

function readIdentEnd(source, start) {
  let end = start + 1
  while (end < source.length && isIdentPart(source[end])) end++
  return end
}

function tryMatchHelperCall(body, identStart, helpers) {
  const end = readIdentEnd(body, identStart)
  const ident = body.slice(identStart, end)
  const isProperty = identStart > 0 && body[identStart - 1] === '.'
  if (isProperty || !helpers.has(ident)) return { nextIndex: end, attachments: null }

  const openParen = skipWhitespace(body, end)
  const closeParen = body[openParen] === '(' ? findMatchingDelimiter(body, openParen, '(', ')') : -1
  if (closeParen === -1) return { nextIndex: end, attachments: null }

  return {
    nextIndex: end,
    attachments: extractHelperCallAttachments(helpers.get(ident), body.slice(openParen + 1, closeParen)),
  }
}

function collectHelperCallsInBody(body, helpers) {
  if (helpers.size === 0) return { hasAttach: false, attachments: [] }
  let hasAttach = false
  const attachments = []
  let i = 0

  while (i < body.length) {
    const skipped = skipCodeTriviaOrLiteral(body, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    if (!isIdentStart(body[i])) {
      i++
      continue
    }
    const matched = tryMatchHelperCall(body, i, helpers)
    if (matched.attachments) {
      hasAttach = true
      attachments.push(...matched.attachments)
    }
    i = matched.nextIndex
  }

  return { hasAttach, attachments }
}

function resolveTestCallParen(source, testIndex) {
  if (testIndex > 0 && isIdentPart(source[testIndex - 1])) return -1
  if (isIdentPart(source[testIndex + 4] ?? '')) return -1

  let j = skipWhitespace(source, testIndex + 4)
  if (source.startsWith('.only', j) && !isIdentPart(source[j + 5] ?? '')) {
    j = skipWhitespace(source, j + 5)
  }
  return source[j] === '(' ? j : -1
}

function resolveTestInfoNames(params) {
  const infoNames = ['testInfo']
  const rawSecond = params[1]?.trim() ?? ''
  const ident = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(rawSecond)?.[0]
  if (ident && !infoNames.includes(ident)) infoNames.push(ident)
  return infoNames
}

function buildParsedTest(args, helpers) {
  if (args.length < 2) return null
  const callback = extractCallbackBody(args[args.length - 1])
  if (!callback) return null

  const parsedTitle = parseAttachmentExpression(args[0])
  const title = parsedTitle?.value ?? parsedTitle?.pattern ?? args[0]
  const direct = findAttachCallsInBody(callback.body, resolveTestInfoNames(callback.params))
  const viaHelper = collectHelperCallsInBody(callback.body, helpers)
  const attachments = [...direct.attachments, ...viaHelper.attachments].filter(
    (att) => att.kind === 'literal' || att.kind === 'template',
  )

  return {
    title,
    normalizedBody: callback.body.trim(),
    hasAttach: direct.hasAttach || viaHelper.hasAttach,
    attachments,
  }
}

/**
 * Parses Playwright `test(...)` and `test.only(...)` blocks from a `.spec.ts` source string.
 *
 * @param {string} source
 */
export function parsePlaywrightTests(source) {
  const helpers = collectLocalAttachHelpers(source)
  const tests = []
  let i = 0

  while (i < source.length) {
    const skipped = skipCodeTriviaOrLiteral(source, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const callParen = source.startsWith('test', i) ? resolveTestCallParen(source, i) : -1
    if (callParen !== -1) {
      const closeParen = findMatchingDelimiter(source, callParen, '(', ')')
      if (closeParen !== -1) {
        const parsed = buildParsedTest(
          splitTopLevelArgs(source.slice(callParen + 1, closeParen)),
          helpers,
        )
        if (parsed) tests.push(parsed)
        i = closeParen + 1
        continue
      }
    }
    i++
  }

  return tests
}

function findNewOrChangedTests(baseSource, headSource) {
  const headTests = parsePlaywrightTests(headSource)
  if (baseSource === null || baseSource === undefined) {
    return headTests
  }
  const baseCounts = new Map()
  for (const testCase of parsePlaywrightTests(baseSource)) {
    const key = `${testCase.title}\0${testCase.normalizedBody}`
    baseCounts.set(key, (baseCounts.get(key) ?? 0) + 1)
  }

  return headTests.filter((testCase) => {
    const key = `${testCase.title}\0${testCase.normalizedBody}`
    const remaining = baseCounts.get(key) ?? 0
    if (remaining > 0) {
      baseCounts.set(key, remaining - 1)
      return false
    }
    return true
  })
}

function inspectChangedSpecs(changedSpecFiles, readHeadFile, readBaseFile) {
  const missingAttachTests = []
  const producedAttachments = []

  for (const specFile of changedSpecFiles) {
    const headSource = readHeadFile(specFile)
    if (!headSource) continue
    const changedTests = findNewOrChangedTests(readBaseFile(specFile), headSource)
    for (const testCase of changedTests) {
      if (WHEN_THEN_RE.test(testCase.title) && !testCase.hasAttach) {
        missingAttachTests.push({ file: specFile, title: testCase.title })
      }
      producedAttachments.push(...testCase.attachments)
    }
  }

  return { missingAttachTests, producedAttachments }
}

function findUnmatchedAttachments(prBody, producedAttachments) {
  const bodyNames = extractPlaywrightAttachmentNames(prBody)
  if (!bodyNames) return []
  return bodyNames.filter((name) => !producedAttachments.some((att) => att.matches(name)))
}

/**
 * @param {{
 *   changedPaths: string[],
 *   prBody: string | null | undefined,
 *   readHeadFile?: (filePath: string) => string | null,
 *   readBaseFile?: (filePath: string) => string | null,
 * }} input
 */
export function verifyUiScreenshots(input) {
  const uiFiles = input.changedPaths.filter(isUiComponentPath)
  const changedSpecFiles = input.changedPaths.filter(isE2eSpecPath)
  const emptyResult = {
    ok: true,
    uiFiles,
    changedSpecFiles,
    missingAttachTests: [],
    unmatchedAttachments: [],
    missingPrBodyEvidence: false,
  }

  if ((uiFiles.length === 0 && changedSpecFiles.length === 0) || hasNaEscape(input.prBody)) {
    return emptyResult
  }

  const { missingAttachTests, producedAttachments } = inspectChangedSpecs(
    changedSpecFiles,
    input.readHeadFile ?? (() => null),
    input.readBaseFile ?? (() => null),
  )
  const unmatchedAttachments = findUnmatchedAttachments(input.prBody, producedAttachments)
  const missingPrBodyEvidence = uiFiles.length > 0 && !hasScreenshotOrNa(input.prBody)
  const ok =
    !missingPrBodyEvidence &&
    missingAttachTests.length === 0 &&
    unmatchedAttachments.length === 0

  return {
    ok,
    uiFiles,
    changedSpecFiles,
    missingAttachTests,
    unmatchedAttachments,
    missingPrBodyEvidence,
  }
}

function createGitReaders(repoRoot, baseRef) {
  let mergeBaseCache
  const remoteBase = baseRef.startsWith('origin/') ? baseRef : `origin/${baseRef}`
  return {
    readHeadFile(filePath) {
      const fullPath = path.join(repoRoot, filePath)
      return existsSync(fullPath) ? readFileSync(fullPath, 'utf8') : null
    },
    readBaseFile(filePath) {
      try {
        if (mergeBaseCache === undefined) {
          mergeBaseCache = execFileSync('git', ['merge-base', 'HEAD', remoteBase], {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).trim()
        }
        return execFileSync('git', ['show', `${mergeBaseCache}:${filePath}`], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        })
      } catch {
        return null
      }
    },
  }
}

function formatFailureReasons(result) {
  const reasons = []
  if (result.missingPrBodyEvidence) {
    reasons.push(
      `missing screenshot evidence for: ${result.uiFiles.join(', ')}. Name the Playwright screenshot attachments in a \`Screenshots: Playwright attachments – <names>\` line, attach screenshots in the PR body (markdown image, <img>, or GitHub attachment URL), or add a \`Screenshots: n/a – <reason>\` line.`,
    )
  }
  if (result.missingAttachTests.length > 0) {
    const testList = result.missingAttachTests.map((t) => `${t.file}: "${t.title}"`).join('; ')
    reasons.push(`new or changed UI WHEN/THEN test(s) without testInfo.attach: ${testList}`)
  }
  if (result.unmatchedAttachments.length > 0) {
    reasons.push(
      `PR body names Playwright attachment(s) not produced by any new or changed e2e test: ${result.unmatchedAttachments.join(', ')}`,
    )
  }
  return reasons.join(' | ')
}

export function runUiScreenshotsCheckCli(env = readRiskCheckCliEnv(), deps = {}) {
  const log = deps.log ?? console.log
  const logError = deps.logError ?? console.error
  const changedPaths = deps.changedPaths ?? listChangedPathsAgainstBase(env.repoRoot, env.baseRef)
  const gitReaders =
    deps.readHeadFile && deps.readBaseFile ? null : createGitReaders(env.repoRoot, env.baseRef)

  const result = verifyUiScreenshots({
    changedPaths,
    prBody: env.prBody,
    readHeadFile: deps.readHeadFile ?? gitReaders.readHeadFile,
    readBaseFile: deps.readBaseFile ?? gitReaders.readBaseFile,
  })

  if (result.uiFiles.length === 0 && result.changedSpecFiles.length === 0) {
    log('::notice::UI screenshot check skipped (no non-test core-web .tsx or e2e .spec.ts files changed).')
    return 0
  }

  if (result.ok) {
    log(
      `::notice::UI screenshot check passed (${result.uiFiles.length} UI file(s), ${result.changedSpecFiles.length} e2e spec(s) checked).`,
    )
    return 0
  }

  logError(`::error::UI screenshot check failed: ${formatFailureReasons(result)}`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = runUiScreenshotsCheckCli()
}
